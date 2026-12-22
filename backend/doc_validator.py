"""
Authoritative backend ID document classification, OCR extraction, and format validation.
Pipeline stages:
  A. Image quality assessment (decode, EXIF orientation, resolution, sharpness)
  B. Document detection (proportions, edge structure, ID portrait face vs selfie)
  C. Document classification (RapidOCR + multi-signal scoring across rotations)
  D. Document-specific & country-specific format validation
  E. Strict selected vs. detected document matching
  F. Final decision + masked diagnostic logging
"""
import io
import logging
import os
import re
import subprocess
import tempfile
from typing import Any, Callable, Dict, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps
from rapidocr_onnxruntime import RapidOCR

logger = logging.getLogger("faceauth.doc_validator")

_RAPID_OCR: Optional[RapidOCR] = None


def _get_rapid_ocr() -> RapidOCR:
    global _RAPID_OCR
    if _RAPID_OCR is None:
        _RAPID_OCR = RapidOCR()
    return _RAPID_OCR


COUNTRY_DOCUMENTS = {
    "IN": ["Aadhaar Card", "PAN Card", "Passport", "Driving Licence", "Voter ID"],
    "US": ["Passport", "Driver's License", "State ID Card"],
    "GB": ["Passport", "Driving Licence", "Biometric Residence Permit"],
    "CA": ["Passport", "Driver's Licence", "Provincial ID Card"],
    "AU": ["Passport", "Driver's Licence", "Photo ID Card"],
    "EU": ["National ID Card", "Passport", "Residence Permit"],
    "OTHER": ["Passport", "National ID Card", "Driver's License"],
}

DOC_TYPE_LABELS = {
    "aadhaar": "Aadhaar Card",
    "pan": "PAN Card",
    "passport": "Passport",
    "dl": "Driving Licence",
    "voter": "Voter ID",
    "national_id": "National ID Card",
    "residence_permit": "Residence Permit",
}

MAX_DOC_BYTES = 8_000_000


class DocumentValidationError(Exception):
    """Structured validation error raised when a document fails any check."""

    def __init__(
        self,
        message: str,
        error_code: str = "INVALID_DOCUMENT",
        selected_document: str = "unknown",
        detected_document: str = "unknown",
        status_code: int = 400,
    ):
        super().__init__(message)
        self.message = message
        self.error_code = error_code
        self.selected_document = selected_document
        self.detected_document = detected_document
        self.status_code = status_code

    def to_payload(self) -> Dict[str, Any]:
        return {
            "success": False,
            "verified": False,
            "selected_document": self.selected_document,
            "detected_document": self.detected_document,
            "error_code": self.error_code,
            "message": self.message,
        }


# Verhoeff tables for 12-digit Indian Aadhaar checksum validation
_VERHOEFF_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)
_VERHOEFF_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)


def verhoeff_valid(digits: str) -> bool:
    if not digits.isdigit() or len(digits) != 12 or digits[0] in ("0", "1"):
        return False
    c = 0
    for i, ch in enumerate(reversed(digits)):
        c = _VERHOEFF_D[c][_VERHOEFF_P[i % 8][int(ch)]]
    return c == 0


def _mrz_char_val(ch: str) -> int:
    if ch == "<":
        return 0
    if "0" <= ch <= "9":
        return ord(ch) - ord("0")
    if "a" <= ch <= "z":
        return ord(ch) - ord("a") + 10
    if "A" <= ch <= "Z":
        return ord(ch) - ord("A") + 10
    return 0


def mrz_check_digit(field: str) -> int:
    weights = (7, 3, 1)
    total = sum(_mrz_char_val(c) * weights[i % 3] for i, c in enumerate(field))
    return total % 10


def selected_doc_key(doc_type: str) -> str:
    low = doc_type.strip().lower()
    if "aadhaar" in low or "aadhar" in low:
        return "aadhaar"
    if "pan" in low:
        return "pan"
    if "passport" in low:
        return "passport"
    if "licen" in low:
        return "dl"
    if "voter" in low:
        return "voter"
    if "residence" in low:
        return "residence_permit"
    if "national" in low or "state id" in low or "provincial" in low or "photo id" in low:
        return "national_id"
    return "other"


def _decode_image_with_exif(data: bytes) -> Optional[np.ndarray]:
    """Decode JPEG/PNG/WebP bytes while applying EXIF orientation and RGB->BGR normalization."""
    try:
        pil_img = Image.open(io.BytesIO(data))
        pil_img = ImageOps.exif_transpose(pil_img)
        if pil_img.mode != "RGB":
            pil_img = pil_img.convert("RGB")
        rgb = np.array(pil_img, dtype=np.uint8)
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    except Exception:
        return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


def _run_rapid_ocr(img: np.ndarray) -> str:
    h, w = img.shape[:2]
    ocr_img = img
    if max(h, w) < 900:
        scale = 1100.0 / float(max(h, w))
        ocr_img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)
    elif max(h, w) > 1800:
        scale = 1600.0 / float(max(h, w))
        ocr_img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

    engine = _get_rapid_ocr()
    res, _ = engine(ocr_img)
    if not res:
        return ""
    return "\n".join(str(item[1]) for item in res if len(item) >= 2 and item[1]).lower()


def extract_document_text(img: np.ndarray, ocr_bin: str = "") -> Tuple[str, str]:
    """Run in-process RapidOCR first, with optional doc_ocr binary fallback."""
    try:
        text = _run_rapid_ocr(img)
        if text.strip():
            return text, "rapidocr"
    except Exception as exc:
        logger.warning(f"RapidOCR error: {exc}")

    if ocr_bin and os.path.exists(ocr_bin):
        tmp_path = ""
        try:
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
                tmp_path = tmp.name
            cv2.imwrite(tmp_path, img)
            res = subprocess.run([ocr_bin, tmp_path], capture_output=True, text=True, timeout=10)
            if res.returncode == 0 and res.stdout.strip():
                return res.stdout.lower(), "apple_vision"
        except Exception:
            pass
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
    return "", "none"


def _detect_country_from_text(ocr_text: str) -> Optional[str]:
    compact = re.sub(r"[^a-z0-9<]", "", ocr_text)
    if any(
        k in compact
        for k in (
            "republicofindia",
            "governmentofindia",
            "govtofindia",
            "uidai",
            "aadhaar",
            "incometaxdepartment",
            "p<ind",
        )
    ):
        return "IN"
    if any(k in compact for k in ("unitedstatesofamerica", "p<usa", "departmentofstate")):
        return "US"
    if any(k in compact for k in ("unitedkingdom", "p<gbr", "dvla", "hmpassport")):
        return "GB"
    if any(k in compact for k in ("p<can", "canada")):
        return "CA"
    if any(k in compact for k in ("commonwealthofaustralia", "p<aus", "australia")):
        return "AU"
    return None


def classify_document_scores(ocr_text: str) -> Tuple[Dict[str, float], Dict[str, Any]]:
    """Score each candidate document type using both spaced and space-normalized OCR text."""
    scores: Dict[str, float] = {k: 0.0 for k in DOC_TYPE_LABELS}
    meta: Dict[str, Any] = {"indicators": []}
    compact = re.sub(r"[^a-z0-9<]", "", ocr_text)

    # 1. PAN Card (India)
    pan_matches = re.findall(r"[a-z]{3}[abcfghljptf][a-z]\d{4}[a-z]", compact)
    if "incometax" in compact:
        scores["pan"] += 0.50
        meta["indicators"].append("pan:incometax")
    if "permanentaccount" in compact:
        scores["pan"] += 0.45
        meta["indicators"].append("pan:permanentaccount")
    if pan_matches:
        scores["pan"] += 0.40
        meta["pan_format_valid"] = True
        meta["indicators"].append("pan:id_pattern")
    if "govtofindia" in compact and scores["pan"] > 0:
        scores["pan"] += 0.10
        meta["indicators"].append("pan:govtofindia")

    # 2. Aadhaar Card (India)
    if "aadhaar" in compact or "aadhar" in compact or "meraaadhaar" in compact:
        scores["aadhaar"] += 0.50
        meta["indicators"].append("aadhaar:keyword")
    if "uidai" in compact or "uniqueidentification" in compact:
        scores["aadhaar"] += 0.45
        meta["indicators"].append("aadhaar:uidai")

    aadhaar_nums = re.findall(r"\b(\d{4})\s*(\d{4})\s*(\d{4})\b", ocr_text)
    masked_aadhaar = re.search(r"\b[x*]{4}\s*[x*]{4}\s*\d{4}\b", ocr_text)
    if aadhaar_nums:
        valid_verhoeff = any(verhoeff_valid("".join(parts)) for parts in aadhaar_nums)
        meta["aadhaar_checksum_valid"] = valid_verhoeff
        scores["aadhaar"] += 0.40 if valid_verhoeff else 0.15
        meta["indicators"].append("aadhaar:12digit_verhoeff" if valid_verhoeff else "aadhaar:12digit")
    elif masked_aadhaar:
        scores["aadhaar"] += 0.35
        meta["indicators"].append("aadhaar:masked")
    if "governmentofindia" in compact and (scores["aadhaar"] > 0 or any(k in compact for k in ("male", "female", "yearofbirth", "yob"))):
        scores["aadhaar"] += 0.15
        meta["indicators"].append("aadhaar:govtofindia")

    # 3. Passport
    if "passport" in compact:
        scores["passport"] += 0.55
        meta["indicators"].append("passport:keyword")
    if "p<" in compact:
        scores["passport"] += 0.40
        meta["mrz_detected"] = True
        meta["indicators"].append("passport:mrz")
    mrz_num = re.search(r"([a-z0-9]{9})(\d)[a-z]{3}\d{6}(\d)", compact)
    if mrz_num:
        doc_no, chk = mrz_num.group(1), int(mrz_num.group(2))
        meta["mrz_checksum_valid"] = mrz_check_digit(doc_no) == chk
        if meta["mrz_checksum_valid"]:
            scores["passport"] += 0.25
            meta["indicators"].append("passport:mrz_checksum")

    # 4. Driving Licence / Driver's License
    if any(k in compact for k in ("drivinglicen", "driverlicen", "driverslicen")):
        scores["dl"] += 0.60
        meta["indicators"].append("dl:keyword")
    if any(k in compact for k in ("dlno", "licenceno", "licenseno", "motor", "transport")):
        scores["dl"] += 0.25
        meta["indicators"].append("dl:field")

    # 5. Voter ID
    if "electioncommission" in compact or "elector" in compact:
        scores["voter"] += 0.60
        meta["indicators"].append("voter:keyword")
    if "epic" in compact:
        scores["voter"] += 0.25

    # 6. National / State / Photo ID
    if any(k in compact for k in ("identitycard", "nationalid", "stateid", "identificationcard", "photocard", "provincial")):
        scores["national_id"] += 0.55
        meta["indicators"].append("national_id:keyword")

    # 7. Residence Permit
    if "residencepermit" in compact or "biometricresidence" in compact:
        scores["residence_permit"] += 0.60
        meta["indicators"].append("residence_permit:keyword")

    return scores, meta


def _detect_id_faces(img: np.ndarray, detector: Any):
    h, w = img.shape[:2]
    scale = min(1.0, 800.0 / max(w, h))
    det_img = cv2.resize(img, (int(w * scale), int(h * scale))) if scale < 1.0 else img
    dh, dw = det_img.shape[:2]
    faces = detector.get(det_img)
    if faces:
        return faces, dw, dh
    for half in (det_img[:, : dw // 2 + 40], det_img[:, max(0, dw // 2 - 40) :]):
        sub_faces = detector.get(half)
        if sub_faces:
            return sub_faces, dw, dh
    return [], dw, dh


def validate_id_document(
    data: bytes,
    country: str,
    doc_type: str,
    detector: Any,
    ocr_bin: str = "",
    ocr_fn: Optional[Callable[[np.ndarray], str]] = None,
) -> Dict[str, Any]:
    selected_key = selected_doc_key(doc_type)

    # Stage A: Image quality & decoding
    if not data:
        raise DocumentValidationError("No document file uploaded.", "INVALID_DOCUMENT", selected_key, "unknown")
    if len(data) > MAX_DOC_BYTES:
        raise DocumentValidationError("Document file is too large (max 8 MB).", "FILE_TOO_LARGE", selected_key, "unknown")
    if country not in COUNTRY_DOCUMENTS:
        raise DocumentValidationError("Select a valid country.", "INVALID_COUNTRY", selected_key, "unknown")
    if doc_type not in COUNTRY_DOCUMENTS[country]:
        raise DocumentValidationError("Select a valid document type for your country.", "INVALID_DOCUMENT_TYPE", selected_key, "unknown")

    img = _decode_image_with_exif(data)
    if img is None:
        raise DocumentValidationError(
            "Corrupted or unsupported image file. Upload a clear JPG, PNG, or WebP photo.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    h, w = img.shape[:2]
    if w < 350 or h < 220:
        raise DocumentValidationError(
            "Image quality is too low. Please upload a clearer image.",
            "LOW_IMAGE_QUALITY",
            selected_key,
            "unknown",
        )

    ratio = w / float(h)
    if not (0.50 <= ratio <= 2.35):
        raise DocumentValidationError(
            "The uploaded image is not a recognized identity document.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if lap_var < 20.0:
        raise DocumentValidationError(
            "Image quality is too low. Please upload a clearer image.",
            "LOW_IMAGE_QUALITY",
            selected_key,
            "unknown",
        )

    edges = cv2.Canny(gray, 60, 180)
    edge_density = float(np.count_nonzero(edges)) / float(w * h)
    if edge_density < 0.012:
        raise DocumentValidationError(
            "The uploaded image is not a recognized identity document.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    # Stage B & C: Try 0 deg first, then 90/180/270 if rotated document yields low/no classification
    rotations = [
        (0, img),
        (90, cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)),
        (180, cv2.rotate(img, cv2.ROTATE_180)),
        (270, cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)),
    ]

    best_attempt = None
    for angle, rot_img in rotations:
        if ocr_fn is not None:
            ocr_text, ocr_engine = ocr_fn(rot_img), "custom"
        else:
            ocr_text, ocr_engine = extract_document_text(rot_img, ocr_bin)
        scores, meta = classify_document_scores(ocr_text)
        b_key, b_score = max(scores.items(), key=lambda item: item[1])
        if best_attempt is None or b_score > best_attempt[2]:
            best_attempt = (angle, rot_img, b_score, b_key, scores, meta, ocr_text, ocr_engine)
        if b_score >= 0.45:
            break

    angle, active_img, best_score, best_key, scores, meta, ocr_text, ocr_engine = best_attempt
    detected_key = best_key if best_score >= 0.40 else "unknown"
    selected_score = scores.get(selected_key, 0.0)

    logger.info(
        "[DOC_VERIFY] country=%s selected=%s dims=%dx%d rot=%d engine=%s detected=%s conf=%.2f indicators=%s",
        country,
        selected_key,
        w,
        h,
        angle,
        ocr_engine,
        detected_key,
        best_score,
        meta.get("indicators", []),
    )

    if len(ocr_text.strip()) < 6:
        raise DocumentValidationError(
            "The uploaded image is not a recognized identity document. Upload a clear, readable photo of your ID.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    # Stage E: Strict selected vs. detected document matching
    if detected_key != "unknown" and detected_key != selected_key:
        found_label = DOC_TYPE_LABELS.get(detected_key, detected_key)
        raise DocumentValidationError(
            f"You selected {doc_type}, but uploaded a {found_label}. Please upload your {doc_type}.",
            "DOCUMENT_TYPE_MISMATCH",
            selected_key,
            detected_key,
        )

    if detected_key == "unknown" or selected_score < 0.45:
        raise DocumentValidationError(
            f"The uploaded image does not appear to be a valid {doc_type}. Please upload the correct document.",
            "INVALID_DOCUMENT",
            selected_key,
            detected_key,
        )

    # Stage D: Country-specific check
    detected_country = _detect_country_from_text(ocr_text)
    if detected_country and country != "OTHER" and detected_country != country:
        raise DocumentValidationError(
            f"Invalid document. The uploaded document does not match your selected country ({country}).",
            "COUNTRY_MISMATCH",
            selected_key,
            detected_key,
        )

    # Stage B2: Portrait face presence & selfie rejection on active orientation
    faces, dw, dh = _detect_id_faces(active_img, detector)
    if len(faces) == 0:
        raise DocumentValidationError(
            "The uploaded image is not a recognized identity document.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )
    if len(faces) > 2:
        raise DocumentValidationError(
            "Too many faces detected. Upload a photo of your single ID document only.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    main_face = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
    fw = float(max(0.0, main_face.bbox[2] - main_face.bbox[0]))
    fh = float(max(0.0, main_face.bbox[3] - main_face.bbox[1]))
    face_area_ratio = (fw * fh) / float(dw * dh)
    if face_area_ratio > 0.38:
        raise DocumentValidationError(
            "The uploaded image is not a recognized identity document.",
            "INVALID_DOCUMENT",
            selected_key,
            "unknown",
        )

    return {
        "selected_document": selected_key,
        "detected_document": detected_key,
        "orientation": angle,
        "ocr_engine": ocr_engine,
        "width": w,
        "height": h,
        "edge_density": round(edge_density, 4),
        "face_area_ratio": round(face_area_ratio, 4),
        "confidence": round(min(0.99, selected_score), 2),
    }

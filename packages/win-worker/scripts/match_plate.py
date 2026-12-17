"""Offline geometric evidence only. No automatic labels or grades.
Run with query.png and one or more reference images extracted from original pages.
Coordinates, including the returned query-to-reference matrix, are normalized.
"""
from pathlib import Path
import json
import sys
import cv2
import numpy as np


def features(image):
    h, w = image.shape[:2]
    if min(h, w) < 80 or h*w > 50000000:
        return None
    if image.ndim == 3:
        image = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    factor = min(1., 960/max(w, h))
    image = cv2.resize(image, (round(w*factor), round(h*factor)), interpolation=cv2.INTER_AREA)
    points, data = cv2.ORB_create(nfeatures=1500, fastThreshold=12).detectAndCompute(image, None)
    if data is None or len(data) < 32:
        return None
    return image, np.float32([p.pt for p in points]), data


def register(q, ref):
    if q is None or ref is None:
        return None
    image, xy, descriptors = q
    original, uv, targets = ref
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING)
    pairs = matcher.knnMatch(descriptors, targets, k=2)
    good = [a for a, b in pairs if a.distance < .72*b.distance]
    if len(good) < 24:
        return None
    a = np.float32([xy[m.queryIdx] for m in good])
    b = np.float32([uv[m.trainIdx] for m in good])
    m, flags = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=3)
    if m is None or int(flags.sum()) < 22 or flags.mean() < .72:
        return None
    accepted = flags.ravel().astype(bool)
    if cv2.contourArea(cv2.convexHull(a[accepted])) < image.size*.10:
        return None
    err = np.linalg.norm(a[accepted] @ m[:, :2].T + m[:, 2] - b[accepted], axis=1)
    if np.percentile(err, 95) > 3.1:
        return None
    h, w = image.shape
    scaled = cv2.warpAffine(original, m, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    small = lambda x: cv2.resize(x, (80, 80), interpolation=cv2.INTER_AREA)
    score = float(np.corrcoef(small(image).ravel(), small(scaled).ravel())[0, 1])
    if not np.isfinite(score) or score < .90:
        return None
    rh, rw = original.shape
    matrix = np.diag([1/rw, 1/rh]) @ m @ np.diag([w, h, 1])
    return dict(matrix=matrix.tolist(), inliers=int(flags.sum()), correlation=score,
                p95=float(np.percentile(err, 95)), status='review')


def shortlist(query, references):
    hits = []
    for key, ref in references:
        result = register(query, ref)
        if result:
            hits.append(dict(result, reference=key))
    hits.sort(key=lambda item: item['correlation'], reverse=True)
    if len(hits) > 1 and hits[0]['correlation']-hits[1]['correlation'] < .03:
        return {'status': 'ambiguous'}
    return hits[0] if hits else {'status': 'no-match'}


def read_image(path):
    f = Path(path)
    if not f.is_file() or f.stat().st_size > 48000000:
        raise ValueError('Expected local image file')
    image = cv2.imdecode(np.frombuffer(f.read_bytes(), dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
    return features(image) if image is not None else None


if __name__ == '__main__':
    if len(sys.argv) < 3:
        raise SystemExit('python match_plate.py query.png reference.png [reference2.png ...]')
    print(json.dumps(shortlist(read_image(sys.argv[1]),
                               ((i, read_image(x)) for i, x in enumerate(sys.argv[2:], 1)))))

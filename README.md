# SDVX 채보 찾기

SDVX 선곡 화면의 왼쪽 정보(곡명·작곡가·BPM·레벨)를 폰 카메라로 읽어 [SDVX譜面保管所](https://sdvx.in/sdvx.php)의 채보로 연결하는 웹앱입니다. 인식은 전부 기기 안에서 하며 사진은 어디에도 전송하지 않습니다.

## 실행

    python -m http.server 8000

`http://localhost:8000`을 엽니다. 폰에서 카메라를 쓰려면 HTTPS 주소가 필요합니다.

## 신곡 반영

    node scripts/update-songs.mjs

## 구성

- `js/ocr-worker.js`: 글자 위치 찾기와 읽기
- `js/reader.js`: 사진 준비, 곡 정보 영역만 잘라 다시 읽기
- `js/match.js`: 읽은 글자와 곡 목록 비교, 검색
- `js/app.js`: 카메라와 화면
- `js/sheet.js`: 아래에서 올라오는 시트(열기, 끌어 내리기, 뒤로가기)
- `sw.js`: 오프라인 저장. `models/`나 `vendor/`를 바꾸면 `HEAVY` 버전을 올려야 합니다.
- `scripts/prune_rec.py`: 인식 모델에서 필요 없는 글자를 빼 용량을 줄임

## 출처

- 인식 모델: PaddleOCR PP-OCRv5 mobile (Apache-2.0). `rec.onnx`는 출력 글자를 줄여 수정한 파일입니다.
- 실행 엔진: ONNX Runtime Web (MIT)
- 곡 목록: SDVX譜面保管所

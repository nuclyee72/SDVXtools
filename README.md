# SDVX 채보 찾기

SDVX 선곡 화면의 왼쪽 정보(곡명·작곡가·BPM·레벨)를 폰 카메라로 읽어 [SDVX譜面保管所](https://sdvx.in/sdvx.php)의 채보로 연결하는 웹앱입니다. 인식은 전부 기기 안에서 하며 사진은 어디에도 전송하지 않습니다.

## 실행

    python -m http.server 8000

`http://localhost:8000`을 엽니다. 폰에서 카메라를 쓰려면 HTTPS 주소가 필요합니다.

## 신곡 반영

GitHub Actions(`.github/workflows/update.yml`)가 매주 금요일 새벽에 곡 목록과 자켓을 갱신하고 사이트를 다시 배포합니다. 바로 갱신하려면 저장소의 Actions 탭에서 직접 실행하거나 아래 명령을 쓰고 커밋합니다.

    node scripts/update-songs.mjs
    pip install pillow
    python scripts/update_jackets.py

## VADDICT 갱신 스크립트

지금은 앱에서 버튼을 숨겨 두었습니다(`index.html`의 `.pair`에서 `hidden`을 지우면 다시 보입니다).

`userscript/sdvx-vaddict.user.js`를 PC Chrome의 Tampermonkey에 설치하면, 앱의 `Update VADDICT`를 눌렀을 때 공식 프로필 페이지에서 VADDICT 공식 갱신 코드를 실행합니다. 로그인이 풀려 있으면 로그인 페이지로 보내고, 10분 안에 로그인하고 돌아오면 이어서 실행합니다. 로그인 정보는 읽거나 저장하지 않습니다. 휴대폰 Chrome은 확장 프로그램을 쓸 수 없어 VADDICT 공식 북마클릿을 주소창에서 실행합니다. 기기별 방법은 `guide.html`(앱에서는 `Update VADDICT` 옆의 `?`)에 있습니다.

## 구성

- `js/ocr-worker.js`: 글자 위치 찾기와 읽기
- `js/reader.js`: 사진 준비, 곡 정보 영역만 잘라 다시 읽기, 카메라에서는 같은 곡이 두 번 그럴듯하면 확정
- 주소 뒤에 `?debug`를 붙이면 카메라 해상도와 읽는 시간이 화면에 나옵니다(인식이 안 되는 기기를 확인할 때).
- `js/auto.js`: 버튼 없이 자동으로 인식하기
- `js/saved.js`: 즐겨찾기와 최근 본 채보(기기에만 저장)
- `js/jackets.js`: 자켓 묶음을 받아 기기에 저장하고 꺼내기
- `js/match.js`: 읽은 글자와 곡 목록 비교, 검색. 검색창에 `18`을 적으면 18.0~18.9 전체, `18.0`이나 `18,0`이면 그 레벨만 찾습니다.
- `js/app.js`: 카메라와 화면
- `js/sheet.js`: 아래에서 올라오는 시트(열기, 끌어 내리기, 뒤로가기)
- `sw.js`: 오프라인 저장. `models/`나 `vendor/`를 바꾸면 `HEAVY` 버전을 올려야 합니다.
- `scripts/prune_rec.py`: 인식 모델에서 필요 없는 글자를 빼 용량을 줄임

## 출처

- 인식 모델: PaddleOCR PP-OCRv5 mobile (Apache-2.0). `rec.onnx`는 출력 글자를 줄여 수정한 파일입니다.
- 실행 엔진: ONNX Runtime Web (MIT)
- 곡 목록과 자켓: SDVX譜面保管所. 자켓의 저작권은 각 권리자에게 있습니다.

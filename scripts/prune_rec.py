"""PP-OCRv5 인식 모델의 출력 글자를 필요한 것만 남겨 용량을 줄입니다.

python scripts/prune_rec.py <원본 inference.onnx> <원본 inference.yml>
"""
import json, sys, pathlib
import numpy as np, onnx, yaml
from onnx import numpy_helper as nh

root = pathlib.Path(__file__).resolve().parent.parent
model = onnx.load(sys.argv[1])
chars = yaml.safe_load(open(sys.argv[2], encoding="utf-8"))["PostProcess"]["character_dict"]
labels = [""] + [str(c) for c in chars] + [" "]

need = {chr(c) for c in range(0x20, 0x250)} | {chr(c) for c in range(0x3000, 0x3100)} | {chr(c) for c in range(0x370, 0x400)}
for hi in range(0x81, 0x99):  # JIS 기호와 제1수준 한자
    for lo in range(0x40, 0xFD):
        try: need.add(bytes([hi, lo]).decode("shift_jis"))
        except UnicodeDecodeError: pass
used = set()
for s in json.load(open(root / "data/songs.json", encoding="utf-8")):
    used |= set(s[1] + s[2])
need |= used
keep = [i for i, c in enumerate(labels) if i == 0 or c in need]
print("classes", len(labels), "->", len(keep), "| DB chars not in model:", "".join(sorted(used - set(labels))))

n = len(labels); cut = 0
for t in model.graph.initializer:
    if n in t.dims:
        a = nh.to_array(t); ax = list(t.dims).index(n)
        print("  slice", t.name, a.shape); t.CopyFrom(nh.from_array(np.take(a, keep, axis=ax), t.name)); cut += 1
for node in model.graph.node:
    for at in node.attribute:
        if at.name == "value" and n in at.t.dims:
            a = nh.to_array(at.t); ax = list(at.t.dims).index(n)
            print("  slice const", node.output[0], a.shape); at.t.CopyFrom(nh.from_array(np.take(a, keep, axis=ax), at.t.name)); cut += 1
assert cut == 2, f"expected weight+bias, sliced {cut}"
del model.graph.value_info[:]
for d in model.graph.output[0].type.tensor_type.shape.dim:
    if d.dim_value == n: d.dim_value = len(keep)
onnx.checker.check_model(model)
onnx.save(model, root / "models/rec.onnx")
json.dump([labels[i] for i in keep], open(root / "models/chars.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

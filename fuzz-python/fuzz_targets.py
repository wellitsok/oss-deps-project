# -*- coding: utf-8 -*-
"""
针对知名 Python 项目的模糊测试 (课程加分项方向)
目标:
  1. pyyaml      —— YAML 反序列化解析器 (知名 Python 项目)
  2. packaging   —— pip/setuptools 的依赖版本与需求解析底层库 (依赖主题强相关)
方法: 变异型模糊测试 (mutation-based): 以种子语料为基础做随机字节变异/片段拼接/
      结构化扰动, 检测两类异常信号:
      - 非预期异常类型 (解析器内部错误绕过正常错误通道, 如 TypeError/AttributeError)
      - 资源失控 (RecursionError / 超时 / 内存)
运行: python fuzz_targets.py [seconds_per_target]
"""
import os
import random
import string
import sys
import time
import json
import traceback

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "results", "fuzz-python.json")

# ---------- 变异器 ----------
SEEDS_YAML = [
    b"a: 1\nb: [1, 2, 3]\n", b"- 1\n- 2\n", b"a: &x 1\nb: *x\n",
    b"!!python/object:os.system [\"ls\"]\n", b"{a: {b: {c: 1}}}\n",
    b"key: !!binary |\n  aGVsbG8=\n", b"? multi\n: line\n: key\n",
    b"%YAML 1.1\n---\na: !custom 1\n", b"a: *undefined_ref\n",
    b"deep:\n" + b"  " * 3 + b"x: 1\n", b"a: \"\\x00\\x01\\xff\"\n",
    b"list:\n- - - 1\n", b"anchors: [&a [&b [&c 1]]]\nuse: *a\n",
]
SEEDS_PACKAGING = [
    b"1.0.0", b"==1.2.3", b">=1.0,<2.0", b"requests[security]>=2.8.1 ; python_version<'3'",
    b"1.0.0.post1.dev3", b"1!2.3", b"~=1.4.5", b"!=1.0", b"===foo",
    b"0!0", b"1.0.0-alpha.1+build.5", b"*", b"", b">=1.0.*",
    b"a [ extras , more ] >= 1 , < 2 ; python_version == '3.*'",
]

MUT_TOKENS = [b"__proto__", b"constructor", b"!!python", b"&", b"*", b"[", b"]",
              b"{", b"}", b":", b"\x00", b"\xff", b"- - -", b"%YAML", b"<<",
              b"...", b"---", b"!", b"'", b'"', b"  ", b"\t", b"\n\n\n", b"\\"]
MUT_CHARS = string.printable.encode()


def mutate(data: bytes, rng: random.Random) -> bytes:
    b = bytearray(data)
    for _ in range(rng.randint(1, 6)):
        op = rng.randint(0, 5)
        if not b:
            b = bytearray(b"x")
        i = rng.randrange(len(b))
        if op == 0:      # 随机字节替换
            b[i] = rng.randrange(256)
        elif op == 1:    # token 插入
            b[i:i] = rng.choice(MUT_TOKENS)
        elif op == 2:    # 字符插入
            b[i:i] = bytes([rng.choice(MUT_CHARS)])
        elif op == 3:    # 删除片段
            j = min(len(b), i + rng.randint(1, 8))
            del b[i:j]
        elif op == 4:    # 片段重复 (嵌套放大)
            j = min(len(b), i + rng.randint(1, 12))
            b[i:i] = b[i:j]
        else:            # 截断
            del b[i:]
        if len(b) > 4096:
            b = b[:4096]
    return bytes(b)


_EXPECTED_TYPES = None  # 延迟初始化: (期望异常类型元组, 描述)


def _expected_types():
    global _EXPECTED_TYPES
    if _EXPECTED_TYPES is None:
        import yaml
        from packaging.requirements import InvalidRequirement
        from packaging.specifiers import InvalidSpecifier
        from packaging.version import InvalidVersion
        _EXPECTED_TYPES = (
            yaml.YAMLError, InvalidRequirement, InvalidSpecifier, InvalidVersion,
        )
    return _EXPECTED_TYPES


def classify(exc: BaseException) -> str:
    """返回异常分类: EXPECTED=正常错误通道, 其他=缺陷信号"""
    name = type(exc).__name__
    if name in ("RecursionError", "MemoryError"):
        return "RESOURCE:" + name
    if name in ("ModuleNotFoundError", "ImportError"):
        return "ENV:" + name  # 目标库未安装, 环境问题而非缺陷
    try:
        if isinstance(exc, _expected_types()):
            return "EXPECTED"
    except Exception:
        pass
    return "UNEXPECTED:" + name  # TypeError/AttributeError/KeyError... 解析器缺陷信号


def fuzz_target(label, run_fn, seeds, seconds, rng):
    corpus = [[s, 0] for s in seeds]
    stats = {"target": label, "execs": 0, "findings": [], "counts": {}}
    deadline = time.time() + seconds
    while time.time() < deadline:
        # 从语料选种子 (偏爱覆盖新异常的), 变异
        entries = sorted(corpus, key=lambda e: -e[1])[:10] or corpus
        base = rng.choice(corpus)[0]
        data = mutate(base, rng)
        stats["execs"] += 1
        try:
            run_fn(data)
        except BaseException as e:  # noqa: BLE001 —— fuzz 需要捕获一切
            cls = classify(e)
            stats["counts"][cls] = stats["counts"].get(cls, 0) + 1
            if not cls.startswith("EXPECTED"):
                sig = cls + "|" + str(e)[:120] + "|" + repr(data)[:200]
                if sig not in [f["sig"] for f in stats["findings"]]:
                    stats["findings"].append({"sig": sig, "cls": cls,
                                              "input": repr(data)[:400],
                                              "error": f"{type(e).__name__}: {e}",
                                              "tb": traceback.format_exc(limit=3)})
        else:
            # 正常执行: 随机给语料成员奖励分, 引导向"更有趣"的输入演化
            if rng.random() < 0.05:
                corpus.append([data, 0])
            if rng.random() < 0.02 and corpus:
                rng.choice(corpus)[1] += 1
        if len(corpus) > 400:
            corpus = corpus[200:]
    stats["execs_per_sec"] = round(stats["execs"] / seconds, 1)
    return stats


def run_yaml(data):
    import yaml
    # safe_load: 官方安全入口, 任何绕过其错误通道的异常都是缺陷
    yaml.safe_load(data.decode("utf-8", "ignore"))


def run_packaging_version(data):
    from packaging.version import Version, InvalidVersion
    s = data.decode("utf-8", "ignore")
    try:
        v = Version(s)
        _ = str(v), v.major, v.release  # 触发延迟解析与序列化路径
    except InvalidVersion:
        pass


def run_packaging_requirement(data):
    from packaging.requirements import Requirement, InvalidRequirement
    s = data.decode("utf-8", "ignore")
    try:
        r = Requirement(s)
        _ = str(r), r.name, list(r.extras), str(r.specifier)
    except InvalidRequirement:
        pass


def main():
    seconds = int(sys.argv[1]) if len(sys.argv) > 1 else 300
    rng = random.Random(20261211)
    results = [
        fuzz_target("pyyaml.safe_load", run_yaml, SEEDS_YAML, seconds, rng),
        fuzz_target("packaging.version.Version", run_packaging_version, SEEDS_PACKAGING, seconds // 2, rng),
        fuzz_target("packaging.requirements.Requirement", run_packaging_requirement, SEEDS_PACKAGING, seconds // 2, rng),
    ]
    total = sum(r["execs"] for r in results)
    total_f = sum(len(r["findings"]) for r in results)
    out = {"time": time.strftime("%Y-%m-%d %H:%M:%S"), "seconds_per_target": seconds,
           "total_execs": total, "total_findings": total_f, "targets": results}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"done: {total} execs, {total_f} findings -> {OUT}")
    for r in results:
        print(f"  {r['target']}: {r['execs']} execs, {len(r['findings'])} findings, {r['counts']}")


if __name__ == "__main__":
    main()

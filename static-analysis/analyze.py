# -*- coding: utf-8 -*-
"""
基于 ast 的 Python 源码静态分析工具 (课程鼓励项: 使用 ast 实现静态分析)
功能:
  1. 模块级统计: 文件数/代码行/类/函数
  2. 函数圈复杂度估算 (分支节点计数法, McCabe 风格)
  3. 项目内部 import 依赖图 + 循环依赖检测 (与课题"依赖关系"主题呼应)
  4. 输出 JSON 报告
用法: python analyze.py <源码目录> <输出json>
"""
import ast
import json
import os
import sys
from collections import defaultdict


def file_complexity(tree: ast.AST) -> int:
    """分支节点计数: 每个 if/for/while/except/with/and/or/assert/推导式if +1"""
    n = 0
    for node in ast.walk(tree):
        if isinstance(node, (ast.If, ast.For, ast.While, ast.AsyncFor,
                             ast.ExceptHandler, ast.With, ast.AsyncWith,
                             ast.Assert, ast.IfExp)):
            n += 1
        elif isinstance(node, ast.BoolOp):
            n += len(node.values) - 1
        elif isinstance(node, ast.comprehension):
            n += 1 + len(node.ifs)
        elif isinstance(node, ast.Match):  # py3.10+
            n += len(node.cases)
    return n + 1


def module_name_of(path: str, root: str) -> str:
    rel = os.path.relpath(path, root)
    parts = rel[:-3].replace("\\", "/").split("/")
    if parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts) if parts else "<top>"


def imports_of(tree: ast.AST) -> list:
    """返回本项目内部 import 的模块名列表 (相对导入解析为项目内路径)"""
    out = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                out.append((a.name, 0))
        elif isinstance(node, ast.ImportFrom):
            level = node.level or 0
            mod = node.module or ""
            out.append(("." * level + mod, 0))
    return out


def analyze(root: str):
    root = os.path.abspath(root)
    # 支持 src 布局: 包在 <root>/src/ 下时, 以 src 为代码根 (模块名不含 src 前缀)
    src_layout = os.path.join(root, "src")
    code_root = src_layout if os.path.isdir(src_layout) else root
    # 推断项目包名: 第一个含 __init__.py 的顶层目录
    pkg_prefix = None
    for entry in sorted(os.listdir(code_root)):
        if os.path.isdir(os.path.join(code_root, entry)) and \
           os.path.exists(os.path.join(code_root, entry, "__init__.py")):
            pkg_prefix = entry
            break

    files_stat = []
    import_edges = []          # (src_module, dst_module)
    func_stats = []            # (module, func, complexity, args, loc)
    parse_errors = []

    for dirpath, _, filenames in os.walk(code_root):
        if "tests" in dirpath.split(os.sep) or "test" == os.path.basename(dirpath):
            continue  # 排除测试目录
        for fn in filenames:
            if not fn.endswith(".py"):
                continue
            path = os.path.join(dirpath, fn)
            src_mod = module_name_of(path, code_root)
            try:
                src = open(path, "rb").read()
                tree = ast.parse(src.decode("utf-8", "ignore"), filename=path)
            except SyntaxError as e:
                parse_errors.append(f"{src_mod}: {e}")
                continue
            loc = sum(1 for _ in src.splitlines() if _.strip())
            nclass = nfunc = 0
            for node in ast.walk(tree):
                if isinstance(node, ast.ClassDef):
                    nclass += 1
                elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    nfunc += 1
                    c = file_complexity(node)
                    end = getattr(node, "end_lineno", node.lineno)
                    func_stats.append({
                        "module": src_mod, "func": node.name,
                        "complexity": c, "args": len(node.args.args),
                        "loc": end - node.lineno + 1,
                    })
            files_stat.append({"module": src_mod, "loc": loc,
                               "classes": nclass, "functions": nfunc})
            # 构建内部 import 边
            for name, _lvl in imports_of(tree):
                if name.startswith("."):
                    # 相对导入: 基于 src_mod 的包路径解析
                    base = src_mod.split(".")[:-1] if src_mod != "<top>" else []
                    lvl = len(name) - len(name.lstrip("."))
                    tail = name.lstrip(".")
                    parts = base[: len(base) - (lvl - 1)] if lvl > 1 else base
                    target = ".".join(parts + ([tail] if tail else []))
                else:
                    target = name
                # 只保留项目内部依赖 (顶层包前缀匹配)
                if pkg_prefix and (target == pkg_prefix or target.startswith(pkg_prefix + ".")):
                    import_edges.append((src_mod, target))

    # 循环依赖检测 (Tarjan 简化: DFS 找回边)
    graph = defaultdict(set)
    for s, t in import_edges:
        if s != t:
            graph[s].add(t)
    color = {}  # 0 白 1 灰 2 黑
    cycles = []
    def dfs(u, stack):
        color[u] = 1
        stack.append(u)
        for v in graph[u]:
            if color.get(v, 0) == 0:
                dfs(v, stack)
            elif color.get(v, 0) == 1:
                i = stack.index(v)
                cycles.append(" -> ".join(stack[i:] + [v]))
        stack.pop()
        color[u] = 2
    for node in list(graph):
        if color.get(node, 0) == 0:
            dfs(node, [])

    total_loc = sum(f["loc"] for f in files_stat)
    funcs = sorted(func_stats, key=lambda x: -x["complexity"])
    result = {
        "root": os.path.basename(root),
        "files": len(files_stat),
        "total_loc": total_loc,
        "total_classes": sum(f["classes"] for f in files_stat),
        "total_functions": sum(f["functions"] for f in files_stat),
        "avg_loc_per_file": round(total_loc / max(len(files_stat), 1), 1),
        "internal_import_edges": len(import_edges),
        "circular_dependencies": cycles[:10],
        "parse_errors": parse_errors[:5],
        "top_complexity_functions": funcs[:15],
        "files_top_loc": sorted(files_stat, key=lambda x: -x["loc"])[:10],
    }
    return result


if __name__ == "__main__":
    src_dir, out_json = sys.argv[1], sys.argv[2]
    r = analyze(src_dir)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)
    print(f"analyzed {r['root']}: {r['files']} files, {r['total_loc']} LOC, "
          f"{r['internal_import_edges']} internal import edges, "
          f"{len(r['circular_dependencies'])} cycles -> {out_json}")

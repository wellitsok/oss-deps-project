# -*- coding: utf-8 -*-
"""把大作业报告 DOCX 升级为打印版: 封面页 + 目录域 + 页码页脚 + 章节分页"""
import docx
from docx.shared import Pt, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

SRC = r"D:\work\code\开源软件\大作业报告-开源软件包依赖关系分析与模糊测试.docx"
DST = r"D:\work\code\开源软件\大作业报告-开源软件包依赖关系分析与模糊测试(打印版).docx"

doc = docx.Document(SRC)
first = doc.paragraphs[0]


def add_par(text="", size=16, bold=False, align=WD_ALIGN_PARAGRAPH.CENTER,
            space_after=6, space_before=0, font="黑体"):
    p = first.insert_paragraph_before()
    p.alignment = align
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.space_before = Pt(space_before)
    if text:
        r = p.add_run(text)
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.name = font
        r._element.rPr.rFonts.set(qn("w:eastAsia"), font)
    return p


def add_page_break():
    p = first.insert_paragraph_before()
    p.add_run().add_break(WD_BREAK.PAGE)
    return p


def add_field(p, instr, placeholder=""):
    """在段落 p 中插入 Word 域"""
    r1 = p.add_run()
    fld = OxmlElement("w:fldChar")
    fld.set(qn("w:fldCharType"), "begin")
    r1._element.append(fld)
    r2 = p.add_run()
    it = OxmlElement("w:instrText")
    it.set(qn("xml:space"), "preserve")
    it.text = instr
    r2._element.append(it)
    r3 = p.add_run()
    sep = OxmlElement("w:fldChar")
    sep.set(qn("w:fldCharType"), "separate")
    r3._element.append(sep)
    if placeholder:
        r4 = p.add_run(placeholder)
        r4.font.size = Pt(12)
    r5 = p.add_run()
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    r5._element.append(end)


# ---------- 封面 ----------
add_par("《开源软件基础》课程大作业报告", size=22, bold=True, space_before=60, space_after=40)
add_par("（题目）", size=14, space_after=18)
add_par("开源软件包依赖关系的挖掘、分析与安全验证", size=26, bold=True, space_after=10, font="宋体")
add_par("——基于 deps.dev 开放数据、模糊测试与静态分析", size=15, space_after=60, font="宋体")
add_par("代码仓库：https://github.com/wellitsok/oss-deps-project", size=12, space_after=8, font="宋体")
add_par("数据规模：88,970 个包 / 708 万版本 / 38.2 万依赖边 / 975 万次模糊测试", size=12, space_after=100, font="宋体")
add_par("2026 年 12 月", size=14, space_after=0)
add_page_break()

# ---------- 目录页 ----------
add_par("目  录", size=18, bold=True, space_after=18)
p_toc = first.insert_paragraph_before()
p_toc.paragraph_format.space_after = Pt(6)
add_field(p_toc, r' TOC \o "1-2" \h \z \u ', "（在 Word 中按 Ctrl+A 全选后按 F9，或右键此处选择“更新域”即可生成目录）")
add_page_break()

# ---------- 页脚页码 ----------
footer = doc.sections[0].footer
fp = footer.paragraphs[0]
fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
add_field(fp, " PAGE ", "1")
for r in fp.runs:
    r.font.size = Pt(10.5)

# ---------- 每个一级标题另起一页 ----------
count = 0
for p in doc.paragraphs:
    if p.style.name == "Heading 1" and p.text.strip():
        p.paragraph_format.page_break_before = True
        count += 1

doc.save(DST)
print(f"OK: {DST}")
print(f"分页的一级标题数: {count}")

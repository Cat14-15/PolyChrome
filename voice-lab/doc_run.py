# 문서 만들기: 35B 가 쓴 JSON 명세를 pptx / docx / xlsx 파일로 만든다. 인자: --spec 명세.json --out 파일 경로
import argparse, json, sys, os
ap = argparse.ArgumentParser(); ap.add_argument('--spec', required=True); ap.add_argument('--out', required=True)
a = ap.parse_args()
spec = json.load(open(a.spec, encoding='utf8'))
kind = str(spec.get('type', '')).lower()
FONT = '맑은 고딕'
def S(x): return '' if x is None else str(x)

def build_pptx():
    from pptx import Presentation
    from pptx.util import Inches, Pt, Emu
    from pptx.dml.color import RGBColor
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
    from pptx.enum.shapes import MSO_SHAPE
    acc = RGBColor(0x2F, 0x5D, 0x8A); dark = RGBColor(0x1F, 0x29, 0x37); mid = RGBColor(0x4B, 0x55, 0x63); soft = RGBColor(0xF3, 0xF4, 0xF6)
    try:
        h = str(spec.get('color', '')).lstrip('#')
        if len(h) == 6: acc = RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))
    except Exception: pass
    prs = Presentation(); prs.slide_width = Inches(13.333); prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]; W, H = prs.slide_width, prs.slide_height
    def box(sl, x, y, w, h, fill=None):
        s = sl.shapes.add_shape(MSO_SHAPE.RECTANGLE, x, y, w, h); s.line.fill.background()
        if fill is None: s.fill.background()
        else: s.fill.solid(); s.fill.fore_color.rgb = fill
        return s
    def text(sl, x, y, w, h, t, size, color, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
        tb = sl.shapes.add_textbox(x, y, w, h); tf = tb.text_frame; tf.word_wrap = True; tf.vertical_anchor = anchor
        p = tf.paragraphs[0]; p.alignment = align; r = p.add_run(); r.text = t; r.font.size = Pt(size); r.font.bold = bold; r.font.color.rgb = color; r.font.name = FONT
        return tb
    slides = spec.get('slides') or []
    title = S(spec.get('title') or (slides[0].get('title') if slides else '발표 자료'))
    sl = prs.slides.add_slide(blank); box(sl, 0, 0, W, H, acc); box(sl, Inches(0.9), Inches(3.55), Inches(1.4), Emu(45720), RGBColor(255, 255, 255))
    text(sl, Inches(0.9), Inches(2.0), Inches(11.5), Inches(1.5), title, 44, RGBColor(255, 255, 255), True, anchor=MSO_ANCHOR.BOTTOM)
    if spec.get('subtitle'): text(sl, Inches(0.9), Inches(3.8), Inches(11.5), Inches(1.0), S(spec['subtitle']), 22, RGBColor(0xE5, 0xEC, 0xF4))
    n = 0
    for sd in slides:
        if not isinstance(sd, dict): continue
        n += 1; sl = prs.slides.add_slide(blank); box(sl, 0, 0, Inches(0.22), H, acc)
        text(sl, Inches(0.8), Inches(0.5), Inches(11.7), Inches(1.0), S(sd.get('title')), 32, dark, True, anchor=MSO_ANCHOR.MIDDLE)
        box(sl, Inches(0.85), Inches(1.5), Inches(1.0), Emu(36576), acc)
        bl = [S(b) for b in (sd.get('bullets') or []) if S(b).strip()][:7]
        tbl = sd.get('table'); two = sd.get('right_bullets')
        top = Inches(1.85)
        if isinstance(tbl, list) and tbl and isinstance(tbl[0], list):
            rows = len(tbl); cols = max(len(r) for r in tbl)
            gs = sl.shapes.add_table(rows, cols, Inches(0.85), top, Inches(11.6), Inches(0.5) * rows); t = gs.table
            for i, r in enumerate(tbl):
                for j in range(cols):
                    c = t.cell(i, j); c.text = S(r[j]) if j < len(r) else ''
                    for p in c.text_frame.paragraphs:
                        for rn in p.runs:
                            rn.font.size = Pt(16); rn.font.name = FONT; rn.font.bold = (i == 0); rn.font.color.rgb = RGBColor(255, 255, 255) if i == 0 else dark
                    c.fill.solid(); c.fill.fore_color.rgb = acc if i == 0 else (soft if i % 2 == 0 else RGBColor(255, 255, 255))
            if bl: text(sl, Inches(0.85), top + Inches(0.5) * rows + Inches(0.3), Inches(11.6), Inches(1.5), '\n'.join('• ' + b for b in bl[:3]), 18, mid)
        elif bl:
            has_img = bool(sd.get('image_file')) and os.path.exists(S(sd.get('image_file')))
            width = Inches(11.6) if not two else Inches(5.6)
            if has_img: width = Inches(6.3)
            tb = sl.shapes.add_textbox(Inches(0.85), top, width, Inches(5.0)); tf = tb.text_frame; tf.word_wrap = True
            sz = 24 if len(bl) <= 4 else 20
            for i, b in enumerate(bl):
                p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); p.space_after = Pt(14)
                r = p.add_run(); r.text = '•  ' + b; r.font.size = Pt(sz); r.font.color.rgb = dark; r.font.name = FONT
            if two:
                rb = [S(b) for b in two if S(b).strip()][:6]
                tb = sl.shapes.add_textbox(Inches(6.9), top, Inches(5.6), Inches(5.0)); tf = tb.text_frame; tf.word_wrap = True
                for i, b in enumerate(rb):
                    p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); p.space_after = Pt(14)
                    r = p.add_run(); r.text = '•  ' + b; r.font.size = Pt(sz); r.font.color.rgb = dark; r.font.name = FONT
        if sd.get('image_file') and os.path.exists(S(sd.get('image_file'))):
            try: sl.shapes.add_picture(S(sd['image_file']), Inches(7.45), Inches(2.0), width=Inches(5.3))
            except Exception: pass
        text(sl, Inches(12.0), Inches(6.95), Inches(1.0), Inches(0.4), str(n + 1), 12, mid, align=PP_ALIGN.RIGHT)
        if sd.get('notes'): sl.notes_slide.notes_text_frame.text = S(sd['notes'])
    prs.save(a.out); return {'slides': len(prs.slides)}

def build_docx():
    from docx import Document
    from docx.shared import Pt, RGBColor, Cm
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml.ns import qn
    d = Document()
    for sec in d.sections: sec.left_margin = sec.right_margin = Cm(2.3); sec.top_margin = sec.bottom_margin = Cm(2.2)
    st = d.styles['Normal']; st.font.name = FONT; st.font.size = Pt(11); st.element.rPr.rFonts.set(qn('w:eastAsia'), FONT)
    for name in ('Heading 1', 'Heading 2', 'Heading 3', 'Title'):
        try: h = d.styles[name]; h.font.name = FONT; h.element.rPr.rFonts.set(qn('w:eastAsia'), FONT); h.font.color.rgb = RGBColor(0x1F, 0x29, 0x37)
        except Exception: pass
    if spec.get('title'):
        p = d.add_paragraph(S(spec['title']), style='Title')
    if spec.get('subtitle'):
        p = d.add_paragraph(S(spec['subtitle'])); p.runs[0].font.color.rgb = RGBColor(0x6B, 0x72, 0x80)
    for b in spec.get('blocks') or []:
        if not isinstance(b, dict): continue
        if 'h1' in b: d.add_heading(S(b['h1']), 1)
        elif 'h2' in b: d.add_heading(S(b['h2']), 2)
        elif 'h3' in b: d.add_heading(S(b['h3']), 3)
        elif 'p' in b:
            p = d.add_paragraph(S(b['p'])); p.paragraph_format.space_after = Pt(8); p.paragraph_format.line_spacing = 1.25
        elif 'bullets' in b:
            for it in b['bullets']: d.add_paragraph(S(it), style='List Bullet')
        elif 'numbered' in b:
            for it in b['numbered']: d.add_paragraph(S(it), style='List Number')
        elif 'table' in b and isinstance(b['table'], list) and b['table']:
            rows = b['table']; cols = max(len(r) for r in rows); t = d.add_table(rows=len(rows), cols=cols); t.style = 'Light Grid Accent 1'
            for i, r in enumerate(rows):
                for j in range(cols):
                    c = t.cell(i, j); c.text = S(r[j]) if j < len(r) else ''
                    if i == 0:
                        for rn in c.paragraphs[0].runs: rn.font.bold = True
            d.add_paragraph()
        elif 'pagebreak' in b: d.add_page_break()
    d.save(a.out); return {'blocks': len(spec.get('blocks') or [])}

def build_xlsx():
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference
    from openpyxl.utils import get_column_letter
    wb = Workbook(); first = True; info = []
    thin = Side(style='thin', color='D1D5DB')
    for sh in spec.get('sheets') or []:
        if not isinstance(sh, dict): continue
        ws = wb.active if first else wb.create_sheet(); first = False
        ws.title = (S(sh.get('name')) or 'Sheet')[:31].replace('/', '-').replace('\\', '-').replace('?', '').replace('*', '').replace('[', '').replace(']', '').replace(':', '')
        rows = sh.get('rows') or []
        for r in rows:
            ws.append([x if (isinstance(x, (int, float)) or (isinstance(x, str) and x.startswith('='))) else S(x) for x in r])
        ncol = max((len(r) for r in rows), default=0)
        for j in range(1, ncol + 1):
            c = ws.cell(row=1, column=j); c.font = Font(bold=True, color='FFFFFF', name=FONT); c.fill = PatternFill('solid', fgColor='2F5D8A'); c.alignment = Alignment(horizontal='center', vertical='center')
        for row in ws.iter_rows(min_row=1, max_row=len(rows), max_col=ncol):
            for c in row:
                c.border = Border(left=thin, right=thin, top=thin, bottom=thin)
                if c.row > 1:
                    c.font = Font(name=FONT)
                    if isinstance(c.value, (int, float)) or (isinstance(c.value, str) and c.value.startswith('=')): c.number_format = '#,##0.##'; c.alignment = Alignment(horizontal='right')
        for j in range(1, ncol + 1):
            w = max((len(S(ws.cell(row=i, column=j).value)) for i in range(1, len(rows) + 1)), default=8)
            ws.column_dimensions[get_column_letter(j)].width = min(40, max(10, w * 1.6 + 2))
        ws.freeze_panes = 'A2'
        ch = sh.get('chart')
        if isinstance(ch, dict) and len(rows) >= 2 and ncol >= 2:
            k = S(ch.get('type', 'bar')).lower(); c = {'line': LineChart, 'pie': PieChart}.get(k, BarChart)()
            c.title = S(ch.get('title')) or None
            last = len(rows) - (1 if sh.get('total_row') else 0)
            data = Reference(ws, min_col=2, max_col=ncol, min_row=1, max_row=last); cats = Reference(ws, min_col=1, min_row=2, max_row=last)
            c.add_data(data, titles_from_data=True); c.set_categories(cats); c.height = 8.5; c.width = 16
            ws.add_chart(c, get_column_letter(ncol + 2) + '2')
        info.append(ws.title)
    if first: raise SystemExit('ERROR 시트가 없음')
    wb.save(a.out); return {'sheets': info}

try:
    res = {'pptx': build_pptx, 'docx': build_docx, 'xlsx': build_xlsx}[kind]()
    print('RESULT ' + json.dumps({'file': a.out, 'type': kind, **res}, ensure_ascii=False), flush=True)
except KeyError:
    print('ERROR 알 수 없는 문서 종류: ' + kind, flush=True); sys.exit(1)
except Exception as e:
    print('ERROR ' + type(e).__name__ + ': ' + str(e)[:300], flush=True); sys.exit(1)

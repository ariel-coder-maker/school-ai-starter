"""Makes the PDF fixtures the loader tests read. Everything in them is invented.

    python engine/gen/test/fixtures/make_fixtures.py

sample_guide.pdf  3 pages: an introduction, the assessment objectives (the
                  fictional K/I/C framework of examples/sample_school), a mark scale.
scanned.pdf       1 page holding only a picture: no text a program can read.
"""
import os
import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))

PAGES = [
    """Example Science Framework
Lower secondary, ages 11 to 14. Invented for the School AI Starter.

Introduction
This framework describes what students learn in science and how their
work is assessed. Schools plan their own units and choose their own topics.
Teachers use the objectives on page 2 and the mark scale on page 3.""",
    """Assessment objectives
There are three objectives. Each has numbered strands.

K  Knowing and explaining
   K.1  Describe scientific ideas accurately.
   K.2  Use scientific ideas to explain a new situation.
I  Investigating
   I.1  Plan a fair test with a question and a prediction.
   I.2  Collect and record data safely and accurately.
   I.3  Draw a conclusion from data and say how sure you are.
C  Communicating
   C.1  Present data in a suitable table or graph.
   C.2  Use scientific vocabulary correctly.""",
    """Mark scale
Each strand is marked on four levels:
1 beginning, 2 developing, 3 secure, 4 extending.
A unit assesses at least two objectives.""",
]


def main():
    doc = pymupdf.open()
    for text in PAGES:
        page = doc.new_page(width=595, height=842)
        page.insert_text((60, 80), text, fontsize=11, fontname="helv")
    doc.set_metadata({"title": "Example Science Framework (fictional)", "author": "", "producer": "", "creator": ""})
    doc.save(os.path.join(HERE, "sample_guide.pdf"), garbage=4, deflate=True)

    # A "scan": a page whose only content is a small grey picture.
    pix = pymupdf.Pixmap(pymupdf.csGRAY, pymupdf.IRect(0, 0, 60, 80), False)
    pix.clear_with(200)
    scan = pymupdf.open()
    page = scan.new_page(width=595, height=842)
    page.insert_image(pymupdf.Rect(60, 60, 535, 782), pixmap=pix)
    scan.set_metadata({"title": "", "author": "", "producer": "", "creator": ""})
    scan.save(os.path.join(HERE, "scanned.pdf"), garbage=4, deflate=True)


if __name__ == "__main__":
    main()

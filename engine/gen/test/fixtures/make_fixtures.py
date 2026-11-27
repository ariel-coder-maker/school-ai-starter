"""Makes the PDF fixtures the loader tests read. Everything in them is invented.

    python engine/gen/test/fixtures/make_fixtures.py

sample_guide.pdf  3 pages: an introduction, the assessment objectives (the
                  fictional K/I/C framework of examples/sample_school), a mark scale.
scanned.pdf       1 page holding only a picture: no text a program can read.
forces_reader.pdf 3 pages of a student reader on forces, written for the kit.
                  It goes in examples/sample_school/02_sources/science/, the
                  sample school's classroom library.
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


READER = [
    """Forces around us  (page 1)
A force is a push or a pull. You cannot see a force, but you can see
what it does: it can start something moving, stop it, speed it up, slow
it down or change its direction. Forces are measured in newtons (N).""",
    """Balanced forces  (page 2)
A river ferry crossing at a steady speed has two forces on it that are
the same size and act in opposite directions: the push from its engine
forward, and the drag of the water backward. These are balanced forces.
When the forces on an object are balanced, its motion does not change:
a still object stays still, and a moving one keeps the same speed.""",
    """Unbalanced forces  (page 3)
When one force is bigger than the force against it, the forces are
unbalanced. A cart pushed harder than friction holds it back speeds up.
When friction is bigger than the push, the cart slows down and stops.""",
]
SAMPLE_LIBRARY = os.path.join(HERE, "..", "..", "..", "..", "examples", "sample_school", "02_sources", "science")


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

    reader = pymupdf.open()
    for text in READER:
        page = reader.new_page(width=595, height=842)
        page.insert_text((60, 80), text, fontsize=11, fontname="helv")
    reader.set_metadata({"title": "Forces reader (fictional)", "author": "", "producer": "", "creator": ""})
    os.makedirs(SAMPLE_LIBRARY, exist_ok=True)
    reader.save(os.path.join(SAMPLE_LIBRARY, "forces_reader.pdf"), garbage=4, deflate=True)


if __name__ == "__main__":
    main()

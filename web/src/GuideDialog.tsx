import faq from "../../docs/faq.md?raw"
import { Dialog } from "./Dialog.js"
import { FormattedText } from "./FormattedText.js"
import { guideSections } from "./guide.js"

// One source: docs/faq.md, read in at build time.
const SECTIONS = guideSections(faq)

export function GuideDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog label="How Got6 works" size="wide" onClose={onClose}>
      <header className="dialog-head">
        <h2>How Got6 works</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>
          Close
        </button>
      </header>
      {/* Focusable so the arrow keys scroll it. */}
      <div className="guide" tabIndex={0} role="region" aria-label="Questions and answers">
        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h3>{section.title}</h3>
            {section.questions.map((item) => (
              <div key={item.question} className="guide-item">
                <h4>{item.question}</h4>
                <FormattedText text={item.answer} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  )
}

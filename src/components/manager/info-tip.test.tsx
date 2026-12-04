import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InfoTip } from "./info-tip";

describe("InfoTip", () => {
  it("uses a native touch and keyboard disclosure with a labelled explanation", () => {
    const html = renderToStaticMarkup(<InfoTip label="التجديد">توضيح مختصر.</InfoTip>);

    expect(html).toContain("<details class=\"info-tip\">");
    expect(html).toContain("<summary aria-label=\"معلومات: التجديد\" title=\"معلومات: التجديد\">");
    expect(html).toContain("<span role=\"note\">توضيح مختصر.</span>");
  });
});

"use client";

import {assistantFact, formatFact} from "../lib/assistant";
import {viewIds, type View} from "../lib/navigation";
import type {Ledger} from "../lib/ledger";
import {Icon} from "./icons";

const prompts: Partial<Record<View,string>> = {
  Transactions:"Explain my spending and any unusual changes in this period.",
  Accounts:"Summarize my recorded liquid balances and card outstanding. What is missing?",
  "Payment calendar":"Review upcoming payments and help me prioritize funding.",
  "Monthly budget":"Compare my recorded spending with my budget and suggest adjustments.",
  Goals:"Help me assess how much I can save toward my goals.",
  Investments:"Explain my portfolio figures and identify missing valuations.",
  Tax:"Explain my tax estimates and what evidence I should verify.",
  Documents:"Help me understand which document figures I should verify before using them.",
  Reconciliation:"Explain how to review statement matches and avoid duplicate transactions.",
  "Data & settings":"Explain how my local vault, cloud backup and AI privacy controls work."
};

export function PageBrief({ledger,view,month,asOf,target,allowAssistant = true}: {ledger:Ledger;view:View;month:string;asOf:string;target?:string;allowAssistant?:boolean}) {
  if (view === "Assistant" || view === "Overview") return null;
  const fact = assistantFact(ledger,view,viewIds[view],month,asOf,target);
  const prompt = prompts[view] || `Help me review ${view.toLowerCase()} using the attached figures. Identify missing information and suggest a next step.`;
  return <aside className="atlas-page-brief" aria-label={allowAssistant ? "Page summary and assistant suggestions" : "Page summary"}>
    <span className="atlas-brief-emblem"><Icon name="sparkle" /></span>
    <details key={view}><summary><strong>Your page brief</strong><span>{fact ? "Recorded figures and a suggested next step" : "Get help with this workflow"}</span><Icon name="down" className="atlas-brief-caret" /></summary>
      <p className="muted">On-device summary · {asOf}</p>
      <p className="atlas-brief-figures">{fact ? formatFact(fact,false) : allowAssistant ? "No supported numeric context is available for this page. Attach a document or another page in Assistant when needed." : "No supported numeric context is available for this page."}</p>
      <p>{prompt}</p>
    </details>
    {allowAssistant && <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("atlas-ask-page",{detail:{view,prompt,id:target}}))}><Icon name="bot" /><span>Ask Assistant</span><Icon name="right" /></button>}
  </aside>;
}

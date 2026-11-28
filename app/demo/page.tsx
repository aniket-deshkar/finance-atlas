"use client";
import {useState} from "react";
import "./demo.css";
const scenes = {
  Overview: {title:"Your money, at a glance", text:"A fictional snapshot of income, spending and progress.", cards:[["Income","₹95,000"],["Spending","₹52,000"],["Available to save","₹43,000"]], tip:"Try setting aside a fixed amount shortly after payday."},
  Travel: {title:"A trip worth planning for", text:"Explore how a monthly contribution can move a goal forward.", cards:[["Goal","₹1,80,000"],["Already saved","₹60,000"],["Remaining","₹1,20,000"]], tip:"At ₹20,000 a month, this fictional goal takes about six months, before returns or costs."},
  Calendar: {title:"Know what is coming", text:"A simple view of fictional upcoming commitments.", cards:[["Rent · 1st","₹18,000"],["Card · 8th","₹8,500"],["Subscription · 15th","₹499"]], tip:"Reserve money for upcoming payments before committing to a savings target."},
  Assistant: {title:"Ask better money questions", text:"See examples of questions Finance Atlas is designed to help with.", cards:[["Planning","Can I save for a trip?"],["Spending","What changed this month?"],["People","How much did I pay back?"]], tip:"This preview uses prepared examples. The private workspace offers an Assistant with reviewed cloud requests."}
} as const;
type Scene = keyof typeof scenes;
export default function Demo() {
 const [view,setView] = useState<Scene>("Overview"), item = scenes[view];
 return <main className="demo-shell"><header><strong>✦ Finance Atlas</strong><span>Interactive preview</span><a href="/">Private workspace ↗</a></header><div className="demo-layout"><nav aria-label="Demo navigation"><p>EXPLORE THE DEMO</p>{(Object.keys(scenes) as Scene[]).map(key => <button key={key} aria-current={view===key ? "page" : undefined} onClick={() => setView(key)}>{key}<span>↗</span></button>)}</nav><section className="demo-main"><div className="demo-intro"><span>YOUR FINANCES, IN FOCUS</span><h1>{item.title}</h1><p>{item.text}</p></div><div className="demo-cards">{item.cards.map(([label,value]) => <article key={label}><small>{label}</small><strong>{value}</strong></article>)}</div><aside className="demo-tip"><span>✦ ATLAS INSIGHT</span><h2>A little perspective</h2><p>{item.tip}</p></aside><section className="demo-guide"><h2>Take a look around</h2><ol><li>Choose a section to explore the sample data.</li><li>Open Travel to see a savings scenario.</li><li>Explore Assistant for example questions.</li></ol><p>All figures are fictional. This preview has no account, input fields, live AI, or saved data. For the full app, open the private workspace.</p></section></section></div></main>;
}

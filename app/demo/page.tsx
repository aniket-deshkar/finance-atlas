"use client";
import {useEffect} from "react";
const isDemoBuild = process.env.NEXT_PUBLIC_ATLAS_DEMO === "true";
const demo = isDemoBuild ? "/" : "https://finance-atlas-demo-28fd15da.web.app/";
export default function DemoRedirect() {
  useEffect(() => {window.location.replace(demo);}, []);
  return <main style={{padding:"3rem",fontFamily:"system-ui"}}><h1>Opening the Finance Atlas demo</h1><p>The demo uses a separate browser origin and fictional records.</p><a href={demo}>Open the interactive workspace</a></main>;
}

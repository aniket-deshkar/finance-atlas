# UX and data-boundary review

Scope: workspace navigation, transaction filters, payment calendar, settings, Assistant data flow, the Node API and the checked-in Firestore rules. This is a source review, not a penetration test or a verification of every production IAM, bucket, device or provider setting.

## Firestore rules assessment

```json
{
  "score": 5,
  "summary": "The checked-in Firestore rules deny all direct client reads and writes. This score applies only to those rules; trusted Admin SDK access and Cloud Storage IAM are separate boundaries.",
  "findings": []
}
```

The owner check on the API verifies a Firebase ID token and matches its UID to the configured owner. Direct client access to Firestore is denied; the privileged API and its service-account permissions therefore remain important. The snapshot API accepts encrypted data; the browser encrypts device records, including Assistant history and document originals. Request logging records route templates and status, not bodies or tokens. npm production dependency audits of the web and API packages reported no known advisories on 28 November 2026.

Cloud chat sends the question, selected numeric facts, and optionally recent chat to the configured model provider only after review. The review now displays the payload by default and warns about some likely identifiers. Detection is incomplete: names, addresses and other sensitive information can still be sent. Public finance search sends a fixed topic rather than the question or ledger; public policy research sends the entered public product details. Research results are untrusted: the API now rejects clickable source URLs with embedded credentials, IP addresses, localhost, or local-network names. This is not a complete defense against misleading links or DNS-based redirection. Answers from external sources should be checked.

Not verified in this review: live provider retention and processing terms, the deployed Cloud Run invoker and service-account IAM, Cloud Storage bucket access, all desktop and Android paths, and Python/container dependency vulnerabilities. Context7 and Trail of Bits tools were not available in this session. The checked-in rules were reviewed but not independently tested in a Firebase emulator here.

## Trying Assistant

1. Unlock the workspace and add a few fictional accounts, transactions and goals, or use an existing test workspace.
2. Open **Assistant**. Ask “How much did I spend this month?” to try an on-device answer. Use the context selector when a question needs a specific section.
3. To try cloud AI, connect the owner Google account in **Settings → Assistant & cloud**, then ask an open-ended question such as “Explain three practical ways to build an emergency fund.” Review the displayed message and approve sending. A ready connection or catalog does not prove that the provider has quota or that every model can answer.
4. Try “Can I save ₹20,000 monthly for an international trip?” The app calculates supported personal figures locally and can search using a fixed public topic if public search is enabled. Check the links and any caveats in the response.
5. Review **Settings → Assistant & cloud → AI usage** for run status and recorded estimates. A failure or missing usage can indicate disabled AI, model access, quota, network, or backend configuration; do not assume a failed request was free.

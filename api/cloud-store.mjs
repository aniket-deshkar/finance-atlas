import {createHash} from "node:crypto";

export function createCloud({db, ownerUid, projectScope, bucket, mintToken, analyze}) {
  const userRoot = uid => db.collection("atlasCloud").doc(uid || ownerUid);
  const analysisRoot = db.collection("atlasProject").doc(projectScope || ownerUid || "default");
  const pairings = db.collection("atlasPairings");
  const object = (uid, meta) => bucket.file((uid || ownerUid) + "/" + meta.revision + "/" + meta.digest);
  const sync = {
    async head(uid) {
      return (await userRoot(uid).get()).get("head") ?? null;
    },
    async read(id, uid) {
      const meta = (await userRoot(uid).collection("snapshots").doc(id).get()).data();
      if (!meta) return null;
      const [bytes] = await object(uid, meta).download();
      if (bytes.length !== meta.size || createHash("sha256").update(bytes).digest("hex") !== meta.digest)
        throw Error("Encrypted snapshot integrity check failed.");
      return bytes;
    },
    async put(meta, bytes, expected, uid) {
      const root = userRoot(uid);
      const snapshots = root.collection("snapshots");
      const ref = snapshots.doc(meta.revision);
      const prior = (await ref.get()).data();
      function replay(previous, current) {
        const same = ["digest", "salt", "iv", "size"].every(key => previous[key] === meta[key]);
        return {status: same && current === meta.revision ? "replay" : "conflict", revision: current};
      }
      const head = await sync.head(uid);
      if (prior) return replay(prior, head?.revision ?? null);
      if ((head?.revision ?? null) !== expected) return {status: "conflict", revision: head?.revision ?? null};
      let uploaded = false;
      try {
        await object(uid, meta).save(bytes, {resumable: false, contentType: "application/octet-stream", preconditionOpts: {ifGenerationMatch: 0}});
        uploaded = true;
      } catch (error) {
        if (Number(error.code) !== 412) throw error;
      }
      const outcome = await db.runTransaction(async tx => {
        const [workspace, previous] = await Promise.all([tx.get(root), tx.get(ref)]);
        const latest = workspace.get("head")?.revision ?? null;
        if (previous.exists) {
          // A concurrent commit can own the object even when the head has since advanced.
          const stored = previous.data();
          return {...replay(stored, latest), referenced: stored.digest === meta.digest};
        }
        if (latest !== expected) return {status: "conflict", revision: latest};
        tx.create(ref, meta);
        tx.set(root, {head: meta}, {merge: true});
        return {status: "saved", revision: meta.revision};
      });
      if (outcome.status === "conflict" && uploaded && !outcome.referenced) {
        await object(uid, meta).delete({ignoreNotFound: true}).catch(() => {});
      }
      return {status: outcome.status, revision: outcome.revision};
    }
  };
  return {
    sync, analyze,
    pairing: {
      token: uid => mintToken(uid || ownerUid),
      store: (hashedCode, challenge, expiresAt, uid) => pairings.doc(hashedCode).create({
        uid: uid || ownerUid,
        challenge,
        expiresAt,
        expires: new Date(expiresAt),
      }),
      consume: (hashedCode, matches) => db.runTransaction(async tx => {
        const ref = pairings.doc(hashedCode);
        const ticket = (await tx.get(ref)).data();
        if (!ticket || !matches(ticket.challenge, ticket.expiresAt)) return false;
        tx.delete(ref);
        return {uid: ticket.uid || ownerUid};
      })
    },
    recovery: {
      async read(uid) {
        return (await userRoot(uid).collection("recovery").doc("slot").get()).data() ?? null;
      },
      async save(slot, uid) {
        await userRoot(uid).collection("recovery").doc("slot").set(slot);
      },
      async remove(uid) {
        await userRoot(uid).collection("recovery").doc("slot").delete();
      },
      claim: uid => db.runTransaction(async tx => {
        const recoveryDoc = userRoot(uid).collection("recovery").doc("slot");
        const snap = await tx.get(recoveryDoc);
        const slot = snap.data();
        if (!slot) return {status: "missing"};
        const maxAttempts = Number(slot.maxAttempts) || 5;
        const attempts = Number(slot.attempts) || 0;
        if (attempts >= maxAttempts) {
          tx.delete(recoveryDoc);
          return {status: "locked"};
        }
        const nextAttempts = attempts + 1;
        if (nextAttempts >= maxAttempts) tx.delete(recoveryDoc);
        else tx.update(recoveryDoc, {attempts: nextAttempts});
        return {
          status: "ok",
          attemptsRemaining: Math.max(0, maxAttempts - nextAttempts),
          slot: {
            version: slot.version,
            salt: slot.salt,
            iv: slot.iv,
            wrappedKey: slot.wrappedKey,
            serverSecret: slot.serverSecret,
            createdAt: slot.createdAt,
          },
        };
      }),
    },
    reserveAnalysis: runId => db.runTransaction(async tx => {
      const day = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
      const current = (await tx.get(analysisRoot)).get("analysisUsage");
      const used = current?.day === day ? current.used : 0;
      const ids = current?.day === day && Array.isArray(current.ids) ? current.ids : [];
      if (runId && ids.includes(runId)) return null;
      if (used >= 5) return false;
      tx.set(analysisRoot, {analysisUsage: {day, used: used + 1, ids: runId ? [...ids, runId] : ids}}, {merge: true});
      return true;
    })
  };
}

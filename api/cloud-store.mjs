import {createHash} from "node:crypto";

export function createCloud({db, ownerUid, projectScope, bucket, mintToken, analyze, sendMulticast}) {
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
    }),
    notifications: {
      pushEnabled: Boolean(sendMulticast),
      async status(uid) {
        const root = userRoot(uid);
        const [tokensSnap, scheduleSnap] = await Promise.all([
          root.collection("pushTokens").get(),
          root.collection("notifications").doc("schedules").get(),
        ]);
        const scheduleData = scheduleSnap.data();
        return {
          pushEnabled: Boolean(sendMulticast),
          registeredDevices: tokensSnap.docs.length,
          schedulesCount: Array.isArray(scheduleData?.items) ? scheduleData.items.length : 0,
          updatedAt: scheduleData?.updatedAt ?? null,
          lastDispatchedAt: scheduleData?.lastDispatchedAt ?? null,
        };
      },
      async registerToken({token, userAgent}, uid) {
        const col = userRoot(uid).collection("pushTokens");
        const id = createHash("sha256").update(token).digest("hex");
        const now = new Date().toISOString();
        await col.doc(id).set({token, userAgent: userAgent || "", updatedAt: now});
        const snap = await col.get();
        if (snap.docs.length > 10) {
          const oldest = [...snap.docs]
            .sort((a, b) => String(a.get("updatedAt") || "").localeCompare(String(b.get("updatedAt") || "")))
            .slice(0, snap.docs.length - 10);
          await Promise.all(oldest.map(doc => doc.ref.delete().catch(() => {})));
        }
        return {registeredDevices: Math.min(snap.docs.length, 10), updatedAt: now};
      },
      async removeToken(token, uid) {
        const col = userRoot(uid).collection("pushTokens");
        if (!token || token === "*") {
          const snap = await col.get();
          await Promise.all(snap.docs.map(doc => doc.ref.delete()));
          return {removed: snap.docs.length};
        }
        const id = createHash("sha256").update(token).digest("hex");
        await col.doc(id).delete();
        return {removed: 1};
      },
      async saveSchedules(items, uid) {
        const updatedAt = new Date().toISOString();
        await userRoot(uid).collection("notifications").doc("schedules").set({items, updatedAt}, {merge: true});
        return {schedulesCount: items.length, updatedAt};
      },
      async dispatch({test = false, asOf}, uid) {
        const root = userRoot(uid);
        const [tokensSnap, scheduleSnap] = await Promise.all([
          root.collection("pushTokens").get(),
          root.collection("notifications").doc("schedules").get(),
        ]);
        const docs = tokensSnap.docs.map(d => ({ref: d.ref, token: d.get("token")})).filter(d => typeof d.token === "string" && d.token);
        const items = Array.isArray(scheduleSnap.data()?.items) ? scheduleSnap.data().items : [];
        const day = asOf || new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
        const dueItems = test ? [] : items.filter(item => {
          const diff = Math.round((Date.parse(item.dueDate + "T00:00:00Z") - Date.parse(day + "T00:00:00Z")) / 86_400_000);
          return (diff <= 0 && diff >= -30) || (Array.isArray(item.offsets) && item.offsets.includes(diff));
        });
        if (!docs.length) {
          return {sent: 0, failed: 0, registeredDevices: 0, dueCount: dueItems.length, skippedReason: "no_registered_devices"};
        }
        if (!sendMulticast) {
          return {sent: 0, failed: 0, registeredDevices: docs.length, dueCount: dueItems.length, skippedReason: "messaging_not_configured"};
        }
        if (!test && !dueItems.length) {
          return {sent: 0, failed: 0, registeredDevices: docs.length, dueCount: 0, skippedReason: "nothing_due"};
        }
        const payload = test
          ? {
              title: "Finance Atlas · Push notifications active",
              body: "Web Push notifications are ready for upcoming bills, EMIs, and personal reminders.",
              tag: "finance-atlas-test",
              link: "/#/data-settings",
            }
          : {
              title: `Finance Atlas · ${dueItems.length} reminder${dueItems.length === 1 ? "" : "s"} due`,
              body: dueItems.slice(0, 3).map(item => `${item.title} (${item.dueDate})`).join(" · "),
              tag: `finance-atlas-due-${day}`,
              link: "/#/daily-hub",
            };
        const response = await sendMulticast(docs.map(d => d.token), payload);
        const responses = Array.isArray(response?.responses) ? response.responses : [];
        let sent = Number(response?.successCount ?? 0);
        let failed = Number(response?.failureCount ?? 0);
        if (!responses.length && typeof response?.successCount !== "number") {
          sent = docs.length;
          failed = 0;
        }
        const staleCodes = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
        await Promise.all(responses.map((res, idx) => {
          const code = res?.error?.code;
          if (!res?.success && code && staleCodes.has(code) && docs[idx]?.ref) {
            return docs[idx].ref.delete().catch(() => {});
          }
          return undefined;
        }));
        const lastDispatchedAt = new Date().toISOString();
        await root.collection("notifications").doc("schedules").set({lastDispatchedAt}, {merge: true});
        return {sent, failed, registeredDevices: docs.length, dueCount: dueItems.length, lastDispatchedAt};
      },
    },
  };
}

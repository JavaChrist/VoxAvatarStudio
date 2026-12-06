// Recette Firestore locale. Refuse de démarrer sans l'émulateur sur 127.0.0.1.
// Ne charge pas .env.local et n'accepte qu'un projet demo-.

const emulator = process.env.FIRESTORE_EMULATOR_HOST?.trim();
if (emulator !== "127.0.0.1:8080") {
  console.error("Bloqué : FIRESTORE_EMULATOR_HOST doit valoir 127.0.0.1:8080");
  process.exit(1);
}
for (const key of ["FIREBASE_ADMIN_CLIENT_EMAIL", "FIREBASE_ADMIN_PRIVATE_KEY", "NEXT_PUBLIC_FIREBASE_PROJECT_ID"]) {
  delete process.env[key];
}
process.env.FIREBASE_ADMIN_PROJECT_ID = "demo-voxavatar";

const { FolderActionError, createFolder, deleteFolder, updateFolder } = await import("../src/server/folders.ts");
const { folderNameLockId } = await import("../src/server/folder-locks.ts");
const { createProject, deleteProjects, moveProjects, setProjectFlags } = await import("../src/server/projects.ts");
const { adminDb } = await import("../src/server/firebase-admin.ts");

const me = "owner-me";
const other = "owner-other";
let passed = 0;

async function check(name, fn) {
  await adminDb().recursiveDelete(adminDb().collection("folders"));
  await adminDb().recursiveDelete(adminDb().collection("projects"));
  await adminDb().recursiveDelete(adminDb().collection("folderNameLocks"));
  try {
    await fn();
    passed += 1;
    console.log(`ok  ${name}`);
  } catch (error) {
    console.error(`ECHEC  ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

const code = async (fn) => {
  try {
    await fn();
    return null;
  } catch (error) {
    return error instanceof FolderActionError ? error.code : "other";
  }
};

await check("deux créations simultanées du même nom", async () => {
  const [a, b] = await Promise.allSettled([createFolder(me, "Été", null), createFolder(me, "ete", null)]);
  const ok = [a, b].filter((item) => item.status === "fulfilled");
  if (ok.length !== 1) throw new Error(`attendu 1 succès, reçu ${ok.length}`);
  const names = (await adminDb().collection("folders").where("ownerUid", "==", me).get()).size;
  if (names !== 1) throw new Error(`dossiers restants : ${names}`);
});

await check("renommages concurrents vers le même nom", async () => {
  const left = await createFolder(me, "Gauche", null);
  const right = await createFolder(me, "Droite", null);
  const [a, b] = await Promise.allSettled([
    updateFolder(me, left.id, { name: "Commun" }),
    updateFolder(me, right.id, { name: "commun" }),
  ]);
  if ([a, b].filter((item) => item.status === "fulfilled").length !== 1) throw new Error("les deux renommages ont abouti");
});

await check("déplacements concurrents qui formeraient un cycle", async () => {
  const parent = await createFolder(me, "Parent", null);
  const child = await createFolder(me, "Enfant", parent.id);
  const [a, b] = await Promise.allSettled([
    updateFolder(me, parent.id, { parentId: child.id }),
    updateFolder(me, child.id, { parentId: null }),
  ]);
  const parentAfter = (await adminDb().collection("folders").doc(parent.id).get()).get("parentId");
  const childAfter = (await adminDb().collection("folders").doc(child.id).get()).get("parentId");
  const cycled = parentAfter === child.id && childAfter === parent.id;
  if (cycled) throw new Error("cycle écrit");
  if (a.status === "rejected" && b.status === "rejected" && parentAfter !== null) throw new Error("les deux ont échoué et le parent n'est plus à la racine");
});

await check("création de projet pendant la suppression du dossier", async () => {
  const folder = await createFolder(me, "Clients", null);
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "Sujet de test", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  await Promise.allSettled([deleteFolder(me, folder.id), createProject(user, input, folder.id)]);
  const projects = await adminDb().collection("projects").get();
  for (const doc of projects.docs) {
    if (doc.get("folderId") === folder.id) throw new Error("projet resté dans un dossier supprimé");
  }
  if ((await adminDb().collection("folders").doc(folder.id).get()).exists) throw new Error("dossier encore là");
});

await check("déplacement pendant la suppression du dossier cible", async () => {
  const folder = await createFolder(me, "Cible", null);
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "A classer", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  const project = await createProject(user, input);
  await Promise.allSettled([deleteFolder(me, folder.id), moveProjects(me, [project.id], folder.id)]);
  const saved = await adminDb().collection("projects").doc(project.id).get();
  if (!saved.exists) throw new Error("projet disparu");
  if (saved.get("folderId") === folder.id) throw new Error("projet classé dans un dossier supprimé");
  if (saved.get("topic") !== "A classer") throw new Error("le sujet a changé");
});

await check("suppression avec projet archivé et sous-dossier", async () => {
  const folder = await createFolder(me, "Clients", null);
  const child = await createFolder(me, "Été", folder.id);
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "Archivé", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  const project = await createProject(user, input, folder.id);
  await setProjectFlags(me, [project.id], { archived: true });
  await deleteFolder(me, folder.id);
  const saved = await adminDb().collection("projects").doc(project.id).get();
  if (!saved.exists || saved.get("archivedAt") == null) throw new Error("projet archivé perdu");
  if (saved.get("folderId") != null) throw new Error("le projet n'est pas revenu à la racine");
  const moved = await adminDb().collection("folders").doc(child.id).get();
  if (!moved.exists || moved.get("parentId") != null) throw new Error("sous-dossier non remonté");
});

await check("déplacement groupé avec un projet d'un autre compte", async () => {
  const folder = await createFolder(me, "Clients", null);
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "Mien", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  const mine = await createProject(user, input);
  const foreign = adminDb().collection("projects").doc();
  await foreign.set({ topic: "Eux", ownerUid: other, status: "draft", formats: ["9:16"] });
  const error = await code(() => moveProjects(me, [mine.id, foreign.id], folder.id));
  if (error !== "not_owner") throw new Error(`code ${error}`);
  const saved = await adminDb().collection("projects").doc(mine.id).get();
  if (saved.get("folderId") != null) throw new Error("déplacement partiel");
});

await check("un compte ne voit pas le dossier de l'autre", async () => {
  const secret = await createFolder(other, "Secret", null);
  const error = await code(() => updateFolder(me, secret.id, { name: "Volé" }));
  if (error !== "not_owner") throw new Error(`code ${error}`);
  if ((await adminDb().collection("folders").doc(secret.id).get()).get("name") !== "Secret") throw new Error("nom modifié");
});

await check("trop d'écritures : rien n'est modifié", async () => {
  const folder = await createFolder(me, "Gros", null);
  const batch = adminDb().batch();
  for (let index = 0; index < 500; index += 1) {
    batch.set(adminDb().collection("projects").doc(), { ownerUid: me, topic: `p${index}`, folderId: folder.id, status: "draft" });
  }
  await batch.commit();
  const error = await code(() => deleteFolder(me, folder.id));
  if (error !== "too_many_writes") throw new Error(`code ${error}`);
  if (!(await adminDb().collection("folders").doc(folder.id).get()).exists) throw new Error("dossier effacé malgré le refus");
});

const lockDoc = (owner, parentId, name) => adminDb().collection("folderNameLocks").doc(folderNameLockId(owner, parentId, name));

await check("le renommage libère l'ancien verrou", async () => {
  const folder = await createFolder(me, "Été", null);
  await updateFolder(me, folder.id, { name: "Hiver" });
  if ((await lockDoc(me, null, "Été").get()).exists) throw new Error("ancien verrou encore là");
  const next = await lockDoc(me, null, "Hiver").get();
  if (!next.exists || next.get("folderId") !== folder.id) throw new Error("nouveau verrou absent");
});

await check("le déplacement libère l'ancien verrou", async () => {
  const parent = await createFolder(me, "Clients", null);
  const folder = await createFolder(me, "Été", null);
  await updateFolder(me, folder.id, { parentId: parent.id });
  if ((await lockDoc(me, null, "Été").get()).exists) throw new Error("verrou racine encore là");
  const next = await lockDoc(me, parent.id, "Été").get();
  if (!next.exists || next.get("folderId") !== folder.id) throw new Error("verrou du parent absent");
});

await check("la suppression retire le verrou et permet de recréer le même nom", async () => {
  const folder = await createFolder(me, "Été", null);
  const child = await createFolder(me, "Août", folder.id);
  await deleteFolder(me, folder.id);
  if ((await lockDoc(me, null, "Été").get()).exists) throw new Error("verrou du dossier supprimé encore là");
  if ((await lockDoc(me, folder.id, "Août").get()).exists) throw new Error("verrou de l'ancien parent encore là");
  const moved = await lockDoc(me, null, "Août").get();
  if (!moved.exists || moved.get("folderId") !== child.id) throw new Error("verrou du sous-dossier non remonté");
  const again = await createFolder(me, "ete", null);
  if (!again.id || again.id === folder.id) throw new Error("recréation impossible");
  const locks = await adminDb().collection("folderNameLocks").get();
  const orphans = locks.docs.filter((doc) => doc.get("folderId") !== again.id && doc.get("folderId") !== child.id);
  if (orphans.length !== 0) throw new Error(`${orphans.length} verrou orphelin`);
});

await check("les écritures de verrous comptent dans la limite", async () => {
  const folder = await createFolder(me, "Gros", null);
  for (let index = 0; index < 170; index += 1) {
    await createFolder(me, `Sous ${index}`, folder.id);
  }
  const error = await code(() => deleteFolder(me, folder.id));
  if (error !== "too_many_writes") throw new Error(`code ${error}`);
  if (!(await adminDb().collection("folders").doc(folder.id).get()).exists) throw new Error("dossier effacé malgré le refus");
  if (!(await lockDoc(me, null, "Gros").get()).exists) throw new Error("verrou perdu malgré le refus");
});

await check("la suppression retire le projet du propriétaire et laisse le dossier", async () => {
  const folder = await createFolder(me, "Clients", null);
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "A effacer", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  const mine = await createProject(user, input, folder.id);
  const foreign = await createProject({ uid: other, email: "other@example.com" }, { ...input, topic: "Autre compte" });
  const busy = await createProject(user, { ...input, topic: "Vidéo en cours" });
  await adminDb().collection("projects").doc(busy.id).update({
    avatars: { "9:16": { state: "running", format: "9:16", requestId: "req-test", submittedAt: new Date().toISOString() } },
  });
  await adminDb().collection("signatures").doc("shared-logo").set({ ownerUid: me, name: "Logo partagé" });
  const files = [];
  const items = await deleteProjects(me, [mine.id, foreign.id, busy.id, "inconnu"], async (id) => {
    files.push(id);
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  if (!byId.get(mine.id)?.ok) throw new Error("projet du compte refusé");
  if (byId.get(foreign.id)?.error !== "not_found") throw new Error("projet d'un autre compte visible");
  if (byId.get(busy.id)?.error !== "video_in_progress") throw new Error("vidéo en cours acceptée");
  if (byId.get("inconnu")?.error !== "not_found") throw new Error("identifiant inconnu accepté");
  if (files.includes(foreign.id) || files.includes(busy.id)) throw new Error("fichiers effacés pour un projet refusé");
  if ((await adminDb().collection("projects").doc(mine.id).get()).exists) throw new Error("projet encore là");
  if (!(await adminDb().collection("projects").doc(foreign.id).get()).exists) throw new Error("projet d'un autre compte effacé");
  if (!(await adminDb().collection("folders").doc(folder.id).get()).exists) throw new Error("dossier effacé avec le projet");
  if (!(await adminDb().collection("signatures").doc("shared-logo").get()).exists) throw new Error("ressource de bibliothèque effacée");
});

await check("un échec de fichiers n'efface pas les projets suivants", async () => {
  const user = { uid: me, email: "me@example.com" };
  const input = { topic: "Un", notes: "", tone: "pedagogique", formats: ["9:16"], duration: "15-30" };
  const first = await createProject(user, input);
  const second = await createProject(user, { ...input, topic: "Deux" });
  let calls = 0;
  const items = await deleteProjects(me, [first.id, second.id], async () => {
    calls += 1;
    if (calls === 1) throw new Error("stockage indisponible");
  });
  if (items[0]?.error !== "failed") throw new Error("le premier aurait dû échouer");
  if (!items[1]?.ok) throw new Error("le second aurait dû partir");
  if (!(await adminDb().collection("projects").doc(first.id).get()).exists) throw new Error("fiche effacée malgré l'échec des fichiers");
  if ((await adminDb().collection("projects").doc(second.id).get()).exists) throw new Error("second projet encore là");
});

if (process.exitCode) {
  console.error(`\n${passed} réussites, puis un échec`);
} else {
  console.log(`\n${passed} tests d'intégration réussis`);
}

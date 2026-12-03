import { dialogStyle, ID, escape, warn } from "./common.mjs";

export function affectedRiders(tokens, rideOf, candidates = (token) => token.parent.tokens) {
  const riders = new Map();
  for (const token of tokens) {
    if (rideOf(token)) riders.set(token.uuid, token);
    for (const candidate of candidates(token))
      if (rideOf(candidate)?.mount === token) riders.set(candidate.uuid, candidate);
  }
  return [...riders.values()];
}

export function installRidingDeletion(rideOf, candidates, isChaseToken) {
  const query = ID + ".deleteRidingTokens";
  const confirm = async (tokens) => {
    const riders = affectedRiders(tokens, rideOf, candidates);
    if (!riders.length) return true;
    return !!(await foundry.applications.api.DialogV2.confirm({
      ...dialogStyle(),
      window: { title: "De-Ride before deleting tokens?" },
      content: `<p>Delete ${tokens.map((t) => escape(t.name)).join(", ")} and remove Rider from:</p><ul>${riders.map((t) => `<li>${escape(t.name)}</li>`).join("")}</ul><p>Cancel keeps the tokens and their riding links.</p>`,
      yes: { label: "De-Ride and delete" },
      no: { label: "Cancel" },
      rejectClose: false,
    }));
  };
  CONFIG.queries[query] = async (data, { user }) => {
    if (game.users.activeGM !== game.user) throw new Error("An active GM is required.");
    if (!Array.isArray(data.tokens) || !data.tokens.length) throw new Error("No tokens were specified.");
    const tokens = data.tokens.map((uuid) => fromUuidSync(uuid));
    if (tokens.some((t) => t?.documentName !== "Token" || !t.canUserModify(user, "delete")))
      throw new Error("You cannot delete these tokens.");
    return confirm(tokens);
  };
  const Token = CONFIG.Token.documentClass;
  const preDelete = Token._preDeleteOperation;
  Token._preDeleteOperation = async function (documents, operation, user) {
    const allowed = await preDelete.call(this, documents, operation, user);
    if (allowed === false) return false;
    if (user.isGM && operation.sbsInternal && documents.every(isChaseToken)) return allowed;
    if (!affectedRiders(documents, rideOf, candidates).length) return allowed;
    if (game.user.isGM) return confirm(documents);
    const gm = game.users.activeGM;
    if (!gm) {
      warn("A GM must be connected to confirm deleting mounted tokens.");
      return false;
    }
    return gm.query(query, { tokens: documents.map((t) => t.uuid) }, { timeout: 300000 });
  };
}

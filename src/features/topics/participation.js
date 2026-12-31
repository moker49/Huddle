import { getConnectionDisplayName } from "../../models/connectionDisplay.js";

const order = {going:0,pending:1,declined:2};
const byName = new Intl.Collator(undefined,{sensitivity:"base",numeric:true});

export function compareParticipation(answers,a,b) {
  return order[answers[a.id]?.status ?? "pending"] - order[answers[b.id]?.status ?? "pending"] ||
    byName.compare(getConnectionDisplayName(a),getConnectionDisplayName(b));
}

export function participationCounts(memberIds,answers) {
  const counts = {members:memberIds.length,going:0,pending:0,declined:0};
  for (const id of memberIds) counts[answers[id]?.status ?? "pending"]++;
  return counts;
}

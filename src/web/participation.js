import { app, avatar, button, confirmDialog, dismissOnBackdrop, editTextDialog, el, huddleIcon, labeledField, personCard, report, tool } from "./ui.js";
import { request } from "../services/pocketbase.js";
import { topicService } from "../services/topicService.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { compareParticipation, participationCounts } from "../features/topics/participation.js";

const labels = {members:"All",going:"Going",pending:"Pending",declined:"Declined"};
const glyphs = {going:"check-circle",pending:"clock-outline",declined:"minus-circle-outline"};

// Keep live updates from other members while a local answer is in flight.
function responses(topic,{user,go,signal},draw) {
  let pending;
  function render() {
    if (signal.aborted) return;
    const round = topic.participation;
    const busy = pending && pending.id === round?.id;
    let answers = round?.answers;
    if (busy) answers = pending.answer ? {...answers,[user.id]:pending.answer} : {};
    draw(answers,!!busy);
  }
  async function save(status,note = "") {
    const round = topic.participation;
    if (pending || !round || signal.aborted) return;
    pending = {id:round.id,answer:status && {status,note}};
    render();
    try {
      const result = await request(status ? "respond" : "reset-participation",{
        topicId:topic.id,roundId:round.id,status,note,
      });
      const current = topic.participation;
      if (current?.id === round.id && (!status || current.revision <= result.participation.revision))
        topic.participation = result.participation;
    } finally {
      pending = undefined;
      render();
    }
  }
  async function respond(status) {
    const current = topic.participation?.answers[user.id];
    if (pending || !topic.participation || current?.status === status) return;
    if (status === "going") return save(status);
    const roundId = topic.participation.id;
    const [,leave] = await Promise.all([
      save("declined"),
      confirmDialog("Leave this huddle?","You can stay in the conversation even if you’re not going.","Leave","Stay"),
    ]);
    if (leave && !signal.aborted && topic.participation?.id === roundId && topic.participation.answers[user.id]?.status === "declined") {
      await topicService.leaveTopic(topic.id);
      if (!signal.aborted) go("/",true);
    }
  }
  return {render,respond,save};
}

export function createParticipation(topic,ctx,thread) {
  let panel;
  const prompt = el("div","participation-prompt",el("span","grow","Are you participating?"),
    button("No",() => control.respond("declined")),button("Yes",() => control.respond("going"),null,"primary"));
  const control = responses(topic,ctx,(answers,busy) => {
    panel?.draw(answers,busy);
    const hide = !answers || !!answers[ctx.user.id];
    if (prompt.hidden !== hide) {
      const bottom = thread.scrollHeight - thread.clientHeight - thread.scrollTop <= 1;
      prompt.hidden = hide;
      if (bottom) thread.scrollTop = thread.scrollHeight;
    }
  });
  control.render();
  return {
    prompt,
    refresh:control.render,
    mount(container,getPeople) {
      panel = participationPanel(ctx,topic,control,getPeople);
      container.append(panel.element);
      control.render();
    },
  };
}

function participationPanel({user,go},topic,control,getPeople) {
  let filter = "members";
  const choices = el("div","connected-buttons participation-choices");
  const filters = el("div","connected-buttons participation-filters");
  const list = el("div","huddle-group participation-members");
  const note = button("",editNote,null,"participation-note");
  note.setAttribute("aria-haspopup","dialog");
  const clearNote = tool("Clear note","close_small",() => control.save("going",""));
  clearNote.classList.add("field-clear");
  const noteField = labeledField("Your note",el("div","clearable-field",note,clearNote),{target:note});
  const more = tool("Participation options",huddleIcon("dots-vertical"),() => {
    const menu = el("dialog","bottom-sheet");
    menu.ariaLabel = "Participation options";
    const reset = button("Reset participation",async () => {
      menu.close();
      const round = topic.participation.id;
      if (await confirmDialog("Reset participation?","Everyone’s responses and notes will be cleared.\nAll members will be asked again.","Reset") &&
          topic.participation?.id === round) await control.save();
    },huddleIcon("refresh"),"item sheet-action danger");
    menu.append(el("div","sheet-handle"),el("div","huddle-group",reset));
    dismissOnBackdrop(menu);
    menu.onclose = () => menu.remove();
    app.append(menu);
    menu.showModal();
  });
  async function editNote() {
    const round = topic.participation;
    const mine = round.answers[user.id];
    if (mine?.status !== "going") return;
    const value = await editTextDialog("Participation note",mine.note,{maxLength:100,autoGrow:true});
    if (value != null && value.trim() !== mine.note && topic.participation?.id === round.id &&
        topic.participation.answers[user.id]?.status === "going") await control.save("going",value.trim());
  }
  for (const key of ["going","declined"]) {
    const option = el("button","",key === "going" ? "Going" : "Not going");
    option.dataset.status = key;
    option.onclick = () => control.respond(key).catch(report);
    choices.append(option);
  }
  for (const key of Object.keys(labels)) {
    const option = el("button","");
    option.dataset.filter = key;
    option.onclick = () => {
      filter = key;
      control.render();
      option.scrollIntoView({block:"nearest",inline:"nearest"});
    };
    filters.append(option);
  }
  function draw(answers,busy) {
    if (!answers) return;
    const people = getPeople();
    const mine = answers[user.id];
    const counts = participationCounts(topic.memberIds,answers);
    for (const option of choices.children) {
      option.setAttribute("aria-pressed",String(option.dataset.status === mine?.status));
      option.disabled = busy;
    }
    more.disabled = busy;
    noteField.hidden = mine?.status !== "going";
    note.disabled = busy;
    clearNote.disabled = busy;
    note.textContent = mine?.note || "Optional";
    note.classList.toggle("placeholder",!mine?.note);
    for (const option of filters.children) {
      const key = option.dataset.filter;
      option.textContent = labels[key]+" "+counts[key];
      option.setAttribute("aria-pressed",String(filter === key));
    }
    const members = topic.memberIds.map(id => id === user.id ? user : people.get(id) || {id,displayName:"Huddle member"})
      .filter(m => filter === "members" || (answers[m.id]?.status ?? "pending") === filter)
      .sort((a,b) => compareParticipation(answers,a,b));
    list.replaceChildren();
    for (const member of members) {
      const response = answers[member.id];
      const key = response?.status ?? "pending";
      const ownNote = member.id === user.id && key === "going";
      const row = button("",ownNote ? editNote : () => personCard(member,go),null,"item");
      const badge = el("span","participation-state "+key,huddleIcon(glyphs[key]));
      badge.setAttribute("role","img");
      badge.ariaLabel = labels[key];
      const info = el("span","grow",getConnectionDisplayName(member));
      if (response?.note) info.append(el("small","",response.note));
      row.append(avatar(member),info,badge);
      list.append(row);
    }
    if (!members.length) list.append(el("p","center","No members in this group"));
  }
  const response = labeledField("Your response",choices,{group:true});
  const label = response.firstChild;
  response.prepend(el("div","row",label,more));
  const element = el("section","participation",response,noteField,
    labeledField("Members",filters,{group:true}),list);
  return {element,draw};
}

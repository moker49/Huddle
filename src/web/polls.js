import { app, avatar, button, confirmDiscardChanges, dismissOnBackdrop, el, header, huddleIcon, input, labeledField, tool } from "./ui.js";
import { openEmojiPicker } from "./emojiPicker.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";

export function createPoll(signal, send) {
  const dialog = el("dialog","poll-editor");
  dialog.ariaLabel = "Create poll";
  const question = Object.assign(el("textarea",""),{placeholder:"Ask a question",maxLength:300,rows:2});
  const multiple = input("Allow multiple answers","","checkbox");
  const list = el("div","poll-inputs");
  const rows = [];
  const answers = () => rows.map(row => ({text:row.field.value.trim(),emoji:row.emoji})).filter(a => a.text);
  const create = button("Create",() => {
    send(question.value.trim(),{multiple:multiple.checked,answers:answers(),votes:{},ended:false});
    dialog.close();
  });
  function sync() {
    while (rows.length < 2 || (rows.length < 10 && rows.at(-1).field.value.trim())) addRow();
    rows.forEach(({field,remove},i) => {
      field.placeholder = field.ariaLabel = "Answer " + (i+1);
      remove.ariaLabel = "Remove answer " + (i+1);
      remove.hidden = !field.value && (rows.length <= 2 || i === rows.length-1);
    });
    create.disabled = !question.value.trim() || answers().length < 2;
  }
  function addRow() {
    const field = input("Answer");
    field.maxLength = 100;
    const row = {field,emoji:""};
    const emoji = tool("Add emoji","add_reaction",() => {
      function set(value) {
        row.emoji = value;
        emoji.replaceChildren(value || huddleIcon("emoticon-plus-outline"));
        emoji.title = emoji.ariaLabel = value ? "Remove emoji" : "Add emoji";
      }
      if (row.emoji) set("");
      else return openEmojiPicker(set,signal,"Choose an emoji");
    });
    row.remove = tool("Remove answer","close",() => {
      rows.splice(rows.indexOf(row),1);
      line.remove();
      sync();
    });
    const line = el("div","row poll-input",emoji,field,row.remove);
    field.onkeydown = event => {
      if (event.key === "Enter" && !event.isComposing) rows[rows.indexOf(row)+1]?.field.focus();
    };
    rows.push(row);
    list.append(line);
  }
  async function close() {
    if (!(question.value.trim() || answers().length || multiple.checked || rows.some(r => r.emoji)) ||
        await confirmDiscardChanges()) dialog.close();
  }
  dialog.append(header("Create poll",tool("Close","close",close),create),
    el("div","poll-form stack",labeledField("Question",question),
      labeledField("Answers",list,{group:true}),el("label","row",multiple,"Allow multiple answers"),
      el("small","","Votes are public. You can end the poll, but you can’t edit it after posting.")));
  dialog.oninput = sync;
  dialog.oncancel = event => { event.preventDefault(); close(); };
  const abort = () => dialog.close();
  signal.addEventListener("abort",abort,{once:true});
  dialog.onclose = () => { signal.removeEventListener("abort",abort); dialog.remove(); };
  sync();
  app.append(dialog);
  dialog.showModal();
  question.focus();
}

export function withVote(poll,user,choices) {
  const votes = {...poll.votes};
  if (choices.length) votes[user.id] = {name:user.displayName,choices};
  else delete votes[user.id];
  return {...poll,votes};
}

function answerLabel(answer) {
  return (answer.emoji ? answer.emoji+" " : "") + answer.text;
}

export function pollCard(message,state,user,person,submit) {
  const {poll} = message;
  if (poll.ended) state.draft = undefined;
  const mine = poll.votes[user.id]?.choices || [];
  const voters = Object.entries(poll.votes);
  const groups = poll.answers.map((_,i) => voters.filter(([,vote]) => vote.choices.includes(i)));
  const card = el("section","poll-card");
  const hint = el("small","",poll.ended ? "Poll ended" : poll.multiple ? "Select one or more" : "Select one");
  card.append(el("strong","",message.body),hint);
  const locked = !!(poll.ended || message.status || message.pollBusy);
  const options = poll.answers.map((answer,i) => {
    const bar = el("span","poll-fill");
    const count = el("span","poll-count");
    const mark = el("span","poll-mark");
    const option = el("button","poll-option",bar,el("span","grow",answerLabel(answer)),count,mark);
    option.disabled = locked;
    option.onclick = () => {
      const choices = state.draft ?? mine;
      state.draft = choices.includes(i) ? choices.filter(n => n !== i) :
        poll.multiple ? [...choices,i].sort((a,b)=>a-b) : [i];
      update();
    };
    card.append(option);
    return {option,bar,count,mark};
  });
  const vote = el("button","primary","Vote");
  vote.onclick = () => {
    const choices = state.draft;
    state.draft = undefined;
    submit(choices);
  };
  function renderResults(sheet) {
    sheet.replaceChildren(el("div","sheet-handle"),el("h2","",message.body));
    poll.answers.forEach((answer,i) => {
      sheet.append(el("strong","",answerLabel(answer)+" · "+groups[i].length));
      for (const [id,voter] of groups[i]) {
        const member = id === user.id ? user : person(id) || {id,displayName:voter.name};
        sheet.append(el("div","row reaction-member",avatar(member),getConnectionDisplayName(member)));
      }
    });
  }
  if (state.sheet?.open) renderResults(state.sheet);
  const results = button("",() => {
    state.revealed = true;
    update();
    const sheet = el("dialog","bottom-sheet poll-results");
    state.sheet = sheet;
    sheet.ariaLabel = "Poll results";
    renderResults(sheet);
    dismissOnBackdrop(sheet);
    sheet.onclose = () => { state.sheet = undefined; sheet.remove(); };
    app.append(sheet);
    sheet.showModal();
  },null,"poll-results-button");
  const footer = el("div","row poll-footer",results);
  if (!poll.ended) footer.append(vote);
  card.append(footer);
  function update() {
    const choices = state.draft ?? mine;
    const visible = poll.ended || mine.length || state.revealed;
    options.forEach(({option,bar,count,mark},i) => {
      const selected = choices.includes(i);
      option.setAttribute("aria-pressed",String(selected));
      mark.replaceChildren(huddleIcon(poll.multiple ? selected ? "checkbox-marked" : "checkbox-blank-outline"
        : selected ? "radiobox-marked" : "radiobox-blank"));
      count.textContent = visible ? groups[i].length : "";
      const share = visible && voters.length ? groups[i].length/voters.length : 0;
      bar.style.transform = "scaleX("+share+")";
      const prior = state.shares[i] || 0;
      if (prior !== share && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        bar.animate([{transform:"scaleX("+prior+")"},{transform:bar.style.transform}],{duration:210,easing:"ease-out"});
      state.shares[i] = share;
    });
    vote.disabled = locked || choices.join() === mine.join();
    vote.textContent = mine.length ? choices.length ? "Update vote" : "Retract vote" : "Vote";
    results.textContent = visible ? voters.length + (voters.length === 1 ? " voter" : " voters") + " · Results" : "View results";
  }
  update();
  return card;
}

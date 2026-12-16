import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { app, avatar, button, el, form, header, input, personCard } from "./ui.js";

export async function profile({ user, go, signal, refresh, signOut }) {
  const complete = hasCompleteLocalIdentity(user);
  const name = input("Display name", user.displayName);
  name.required = true;
  const tag = input("@tag", user.tag);
  const phone = input("Phone number", user.phoneNumber.replace(/^#/, ""), "tel");
  phone.pattern = "[0-9]{10}";
  phone.title = "Enter ten digits";
  const edit = form(
    "Save profile",
    async () => {
      await userService.updateProfile({
        displayName: name.value,
        tag: tag.value,
        phoneNumber: phone.value,
      });
      if (!signal.aborted) go("/", true);
    },
    el("label", "", "Display name", name),
    el("p", "", "Add a tag or phone number so friends can find you."),
    el("label", "", "Tag", tag),
    el("label", "", "Phone number", phone),
  );
  app.replaceChildren(
    header("Profile", complete ? () => go("/") : null, button("Sign out", signOut, "logout")),
    edit,
  );
  if (!complete) return;
  const identifier = input("@tag or #phone");
  identifier.required = true;
  const add = form(
    "Add member",
    async () => {
      await connectionService.addConnection(identifier.value);
      if (!signal.aborted) refresh();
    },
    identifier,
  );
  app.append(
    el("h2", "", "My network"),
    add,
    button("Abandoned huddles", () => go("/abandoned-huddles"), "history"),
  );
  const connections = await connectionService.listConnections();
  if (signal.aborted) return;
  for (const person of connections) {
    const row = button(
      getConnectionDisplayName(person),
      () => personCard(person, go),
      null,
      "item",
    );
    row.prepend(avatar(person));
    app.append(row);
  }
}

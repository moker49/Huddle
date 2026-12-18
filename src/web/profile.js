import { connectionService } from "../services/connectionService.js";
import { userService } from "../services/userService.js";
import { hasCompleteLocalIdentity } from "../features/users/identity.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { app, avatar, button, el, form, header, input, personCard } from "./ui.js";
import { notificationState, enableNotifications, disableNotifications } from "../services/notifications.js";

export async function profile({ user, go, signal, refresh, signOut }) {
  const complete = hasCompleteLocalIdentity(user);
  const name = input("Display name", user.displayName);
  name.required = true;
  const edit = form(
    "Save profile",
    async () => {
      await userService.updateProfile({
        displayName: name.value,
      });
      if (!signal.aborted) go("/", true);
    },
    el("label", "", "Display name", name),
    el("p", "", "Phone number: " + user.phoneNumber),
  );
  app.replaceChildren(
    header("Profile", complete ? () => go("/") : null, button("Sign out", signOut, "logout")),
    edit,
  );
  if (!complete) return;
  const notifications = el("section", "stack", el("h2", "", "Notifications"));
  app.append(notifications);
  try {
    const state = await notificationState();
    if (signal.aborted) return;
    if (state.supported) {
      notifications.append(el("p", "", "Notifications show the huddle name and unread message authors."));
      notifications.append(button(state.subscription ? "Disable notifications" : "Enable notifications", async () => {
        if (state.subscription) await disableNotifications();
        else await enableNotifications(state);
        if (!signal.aborted) refresh();
      }));
    } else notifications.append(el("p", "", "Notifications are unavailable here. On iPhone, open Huddle from your Home Screen."));
  } catch {
    notifications.append(el("p", "", "Notifications are unavailable. Try again later."));
  }
  const identifier = input("Phone number", "", "tel");
  identifier.required = true;
  identifier.inputMode = "numeric";
  identifier.pattern = "[0-9]+";
  const add = form(
    "Add member",
    async () => {
      await connectionService.addConnection(identifier.value);
      if (!signal.aborted) refresh();
    },
    identifier,
  );
  app.append(el("h2", "", "My network"), add);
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

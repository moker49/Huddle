import { connectionService } from "./connectionService.js";
import { directoryUserService } from "./directoryUsers.js";
import { localJsonStorage } from "./localJsonStorage.js";
import { messageService } from "./messageService.js";
import { topicService } from "./topicService.js";
import { userService } from "./userService.js";
const appStorageNamespace = "huddle:";
export async function clearLocalAppData() {
  await localJsonStorage.clearNamespace(appStorageNamespace);
  await Promise.all([
    connectionService.resetLocalData(),
    directoryUserService.resetLocalData(),
    messageService.resetLocalData(),
    topicService.resetLocalData(),
    userService.resetLocalData(),
  ]);
}
export async function logOutLocalUser() {
  await Promise.all([connectionService.resetLocalData(), userService.resetLocalData()]);
}

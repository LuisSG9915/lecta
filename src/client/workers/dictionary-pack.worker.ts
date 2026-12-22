import { installPackData, type DictInstallRequest } from "../lib/dictionary-install";

self.onmessage = async (event: MessageEvent<DictInstallRequest>) => {
  const { lang, pack, data } = event.data;
  self.postMessage(await installPackData(lang, pack, data));
};

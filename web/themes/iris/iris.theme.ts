// The iris theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in iris.settings.json and the generated iris.settings.ts;
// change them with `astryx experimental theme editor set iris ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {irisSettings} from './iris.settings';

export const irisTheme = defineTheme({
  extends: irisSettings,
  name: 'iris',
});

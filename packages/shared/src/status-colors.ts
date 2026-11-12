/**
 * Status pill colors, light and dark.
 *
 * PLACEHOLDER: design/status-colors.json was not in the repo when this was written.
 * When it is added, replace these values with the ones from that file (see docs/DECISIONS.md).
 * `light.bg` is also used for the Sheet's conditional formatting.
 */

export interface PillColors {
  bg: string;
  fg: string;
  border: string;
}

export interface StatusColor {
  color_name: string;
  light: PillColors;
  dark: PillColors;
}

const c = (
  color_name: string,
  lbg: string,
  lfg: string,
  dbg: string,
  dfg: string,
): StatusColor => ({
  color_name,
  light: { bg: lbg, fg: lfg, border: lfg + '33' },
  dark: { bg: dbg, fg: dfg, border: dfg + '40' },
});

export const STATUS_COLORS: Record<string, StatusColor> = {
  'RE-UPDATE': c('amber', '#FDECC8', '#7A4A00', '#3D2C0A', '#F6C76B'),
  'LOAD ISSUE': c('red', '#FBD9D6', '#8A1C12', '#43181A', '#F49A92'),
  RESERVED: c('violet', '#E7DEFB', '#4B2A99', '#2C2347', '#C3B0F5'),
  READY: c('green', '#D3F2DC', '#13602F', '#173A24', '#8EDBA8'),
  'HOLD FOR LOAD': c('teal', '#CDEFEC', '#0F5E58', '#123835', '#86D7CF'),
  COVERED: c('indigo', '#DDE3FB', '#2B3C99', '#212A4A', '#AEBBF5'),
  DISPATCHED: c('blue', '#D6E8FB', '#114E8A', '#16304A', '#8DC1F2'),
  'AT THE PU': c('cyan', '#D0EEF7', '#0B5870', '#123440', '#84CFE6'),
  ENROUTE: c('sky', '#DCEFFD', '#0D4F7A', '#163246', '#93C9EE'),
  'AT THE DEL': c('lime', '#E6F4C9', '#3F5A0B', '#2A351A', '#C2E07F'),
  'NO ANSWER': c('orange', '#FDE0C7', '#8A3B00', '#43260F', '#F5AE74'),
  STOP: c('rose', '#FAD6E0', '#86163A', '#42182A', '#F097B2'),
  REST: c('slate', '#E3E7EE', '#334155', '#262C36', '#B8C2D1'),
  'TRUCK ISSUE': c('crimson', '#F8CFCF', '#7F1010', '#451616', '#F08A8A'),
  SHOP: c('brown', '#EFE2D3', '#5E3B17', '#352A1F', '#D7B48D'),
  HOME: c('gray', '#ECECEC', '#3F3F46', '#2A2A2E', '#C4C4CC'),
  UPCOMING: c('outline', '#FFFFFF', '#52525B', '#1C1C20', '#A1A1AA'),
};

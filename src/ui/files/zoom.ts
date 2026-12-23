/** How a picture lies in the window: its scale, and where its top left corner is. */
export interface Lie {
  scale: number;
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}

const MOST = 16;

/** Whole and centred. A small picture is not blown up, unless it is a drawing, which stays sharp. */
export const fitScale = (picture: Size, room: Size, vector: boolean): number => {
  const whole = Math.min(room.width / picture.width, room.height / picture.height);
  return vector ? whole : Math.min(1, whole);
};
/** What a double click goes to from there: its own size, or as large as the window when that is no difference. */
export const otherScale = (picture: Size, room: Size, fit: number): number => (fit < 0.99 || fit > 1.01 ? 1 : Math.min(8, Math.max(2, fitScale(picture, room, true))));

/** Centred where there is room to spare, and never with a gap where there is not. */
export function held({ scale, x, y }: Lie, picture: Size, room: Size): Lie {
  const hold = (at: number, length: number, space: number): number => (length <= space ? (space - length) / 2 : Math.min(0, Math.max(space - length, at)));
  return { scale, x: hold(x, picture.width * scale, room.width), y: hold(y, picture.height * scale, room.height) };
}

/** Zooms so that what lies under `at` stays there. */
export function zoomed(lie: Lie, to: number, at: { x: number; y: number }, picture: Size, room: Size, fit: number): Lie {
  const scale = Math.min(Math.max(MOST, fit * MOST), Math.max(Math.min(fit, 1), to));
  const by = scale / lie.scale;
  return held({ scale, x: at.x - (at.x - lie.x) * by, y: at.y - (at.y - lie.y) * by }, picture, room);
}

// How the close-up maps on the first screen look. Open strambo.me/?tune to try values with sliders,
// then copy them here.
export const CLOSEUPS = {
  // The large map
  big: {
    across: 45, // km from the left edge of the map to the right edge: smaller is closer
    tilt: 45, // degrees: 0 looks straight down, 60 looks towards the horizon
    turn: 0, // degrees: 0 has north at the top
    plane: 0.36, // length of the plane, as a part of the map's width
  },
  // The three small maps below it
  small: { across: 30, tilt: 30, turn: 0, plane: 0.34 },
  whole: 48, // degrees: the tilt over a whole route, which shows how high the line runs and lets the pins stand up
  seat: 73, // degrees: the tilt in the Window seat view. From about 70 on the horizon shows
  height: 1.3, // how tall the mountains are in that view: 1 is their real height
  relief: 0.5, // how strongly the hills are shaded, from 0 to 1
  glide: 7, // seconds the plane takes to reach the place
}

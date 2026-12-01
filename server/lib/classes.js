// Point classes: the octree's classification byte. LAS 1.2 point formats keep 5 bits, so codes stay within 0-31:
// ASPRS codes where they exist, our own (24-30) for pole, vehicle, road marking, fence,
// bollard, trash can and pedestrian.
export const CLASS = Object.freeze({
  never: 0, unassigned: 1, ground: 2, lowVegetation: 3, mediumVegetation: 4, highVegetation: 5, building: 6,
  water: 9, road: 11, wire: 14, pole: 24, vehicle: 25, roadMarking: 26, fence: 27,
  bollard: 28, trashCan: 29, pedestrian: 30,
});

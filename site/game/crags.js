// Portland's crags and some of their classic climbs. Pure data, so Node can test the routes made
// from it. Positions are the BMC access database grid references, nudged onto the cliff line
// in the LIDAR; names, grades and stars are from the UKC logbook (most-logged routes first).
// The game's version of each climb is our own minute-long sequence made from its grade; the moves
// aren't the real route's.
//
// Sources (checked 18 Dec 2026):
//   https://www.ukclimbing.com/logbook/crag.php?id=276 (The Cuttings), id=262 (Blacknor South),
//   id=275 (Cheyne Weares), id=264 (Battleship), id=268 (Wallsend South), id=269 (Coastguard North)
//   https://services.thebmc.co.uk/modules/RAD/View.aspx?id=299, 1824, 296, 1002, 882, 2305
//   https://www.ukclimbing.com/logbook/crags/blacknor_beach-21718 (Fallen Slab Arête, 3a ★★★)
// An entry either lists `sectors`, each with its own climbs and position, or is one sector itself.

export const PORTLAND_CRAGS = Object.freeze([
  {
    id: 'cuttings', name: 'The Cuttings', lat: 50.5421, lon: -2.4212, faces: 'east', style: 'wall',
    blurb: 'An old railway cutting above the east coast. Friendly, sunny in the morning and busy.',
    access: 'Private land: be considerate of walkers on the coast path.',
    climbs: [['Jam', '4c', 2], ['Quality Family Day', '4c', 2], ['Chips with Everything', '5a', 1], ['Chalkie and the Hex 5', '5c', 2], ['Two Fingers', '6a', 2], ['Consommé', '6a+', 2]],
  },
  {
    // an area of several sectors: each climb belongs to one, and sits on that sector's real rock
    id: 'blacknor', name: 'Blacknor', lat: 50.5397, lon: -2.4548, faces: 'west', style: 'slab',
    blurb: 'The long run of the West Cliffs above Weston: slabs and walls over the sea, sun all afternoon.',
    access: 'Rockfall in 2023: check the cliff above you. Approach from the quarry above.',
    sectors: [
      // the huge fallen slab right on the shore at the foot of the landslip, its face to the sea: a
      // block standing ~16 m proud of the boulders in the 1 m LIDAR at SY 67944 71864 (placed from
      // Ross's aerial screenshots). The arête is its left (north) edge as you face it from the sea.
      { id: 'blacknor-beach', name: 'Blacknor Beach · Fallen Slab', lat: 50.54566, lon: -2.45378, style: 'slab', spot: true, shift: -3, maxH: 21,
        climbs: [['Fallen Slab Arête', '3a', 3]] },
      { id: 'blacknor-south', name: 'Blacknor South', lat: 50.5385, lon: -2.4542, style: 'slab',
        climbs: [['Six Good Biceps', '4c', 2], ['Do Ixtlan', '4c', 1], ['It\'s My Life', '5a', 1], ['Well Done Poppet', '5a', 1], ['Talk', '6a+', 2]] },
    ],
  },
  {
    id: 'cheyne', name: 'Cheyne Weares', lat: 50.5321, lon: -2.4352, faces: 'east', style: 'slab',
    blurb: 'East-facing walls above the boulder beach. A quiet morning crag.',
    access: 'Peregrine nesting ban on part of Cheyne Cliff, 1 March to 30 June.',
    climbs: [['Tombstone', '3+', 2], ['Ocean Boulevard', '4c', 1], ['Jasper', '4c', 1], ['Jacob\'s Ladder', '5a', 2], ['Willem', '5a', 1], ['Inception', '5c', 1]],
  },
  {
    id: 'battleship', name: 'Battleship', lat: 50.5347, lon: -2.4536, faces: 'west', style: 'wall',
    blurb: 'The Battleship block and its edge: crimpy walls, the West Cliffs classics.',
    access: 'Use the Weston climbers\' car park; the old Rockfax descent has gone.',
    climbs: [['The Ghost of Saturday Night', '5c', 1], ['Pinch an Inch', '6a', 2], ['Never Drive a Car When You\'re Dead', '6a', 2], ['Lazy Days and Summer Haze', '6a+', 2], ['Inch Perfect, Inchworm', '6b+', 2], ['Victims of Fashion', '7a+', 3]],
  },
  {
    id: 'wallsend', name: 'Wallsend South', lat: 50.5257, lon: -2.4549, faces: 'west', style: 'steep',
    blurb: 'Steeper sea cliff in a quiet cove. Long, pumpy and three-star.',
    access: 'Cut off at high tide. Nesting seabirds until mid-July: avoid routes near nests.',
    climbs: [['Stalker\'s Zone', '6a+', 3], ['Trad Free World', '6b', 3], ['The Watchman', '6b', 3], ['The Jewel of the Isle', '6b+', 3], ['Vin Chaud', '7a', 2], ['Halfway to Heaven', '7b', 3]],
  },
  {
    id: 'coastguard', name: 'Coastguard North', lat: 50.5212, lon: -2.4591, faces: 'west', style: 'steep',
    blurb: 'Grooves and walls below the coastguard lookout, near the Bill.',
    access: 'Steep grassy descent from the lookout. Nesting birds in places in spring.',
    climbs: [['Gun Runner', '6a', 1], ['The Man Who Never Found Himself', '6a+', 2], ['Retaining the Ashes', '6b', 2], ['Nothing but the Groove', '6c+', 3], ['Superfly Guy', '7a', 3], ['Wax Museum', '7b+', 3]],
  },
]);

/** Landmarks for the flyby. */
export const LANDMARKS = Object.freeze([
  { id: 'bill', name: 'Portland Bill', lat: 50.5137, lon: -2.4566 },
  { id: 'verne', name: 'The Verne', lat: 50.5637, lon: -2.4377 },
  { id: 'chesil', name: 'Chesil Beach', lat: 50.5805, lon: -2.4700 },
]);

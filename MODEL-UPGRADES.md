# 3D model upgrades

Every model was rendered and looked at first. Each row says what was weak and what gets added.
Rule kept: what you see is what stops you, so new parts stay inside the collision boxes or are thin / small ground litter.

## Road and alley

| Model | Looked like | Plan |
|---|---|---|
| Fireworks truck | good shape, bare sides | mirrors, wheel arches, mud flaps, exhaust stacks, hazard diamonds, rear doors, spilled rockets |
| Tour bus on its side | plain underside | exhaust, drive shaft, fuel tank, axle beams, cracked glass, spilled luggage |
| Pickup | smooth box truck | wheel arches, mirrors, roll bar, tailgate, spare tyre, tools, mud |
| Cement mixer | odd checker drum | spiral drum ribs, hopper, ladder, ram, spilled concrete |
| Concrete barriers | plain blocks | hazard stripes, warning lamps, chips, lifting loops, fallen cones |
| Billboards | flat shapes | party poster with block lettering, torn flaps, lamps, splinters |
| Fallen lamp post | a bare pipe | fluted base, broken lantern cage, bolts, torn wires, glass |
| Catering van | good, quiet | menu board, cupcakes, mirrors, roof vent, cutlery sign |
| Bins and crates | tidy | hazard label, tied bags, bottles, cans, cardboard box |
| Golf buggy | hard to read | canopy frame, golf bag and clubs, balls, underside battery |
| Generator | good | fuel cap, pull cord, warning sticker, oil puddle, feet |

## Gardens and beach

| Model | Looked like | Plan |
|---|---|---|
| Statue plinth | plain block | name plaque, laurel, creeping ivy, the statue's fallen head |
| Horse trailer | good | hitch wheel, tail lights, roof vents, hay bales, saddle, rope |
| Potting shed | good | broken window, watering can, tipped wheelbarrow, fork, seed packets |
| Logs and stones | good | axe in a stump, wood chips, moss, mushrooms |
| Tractor and trailer | simple | tyre treads, exhaust, headlight glass, rake, seat back |
| Pergola piers | blank walls | stone courses, wisteria in flower, broken beams, lanterns |
| Ice-cream truck | cone reads as a ball | scoop stack with flake, menu, counter cones, chime horn |
| Flatbed | good | load straps, mirrors, stencils, spilled fruit |
| Speedboat | good | propeller, steering wheel, bow rail, cleats, rope coil, life ring, number |
| Rowing boats | plain | keel, rivets, painted oar blades, rope, lobster pot |
| Boathouse | no front detail | shingle rows, ladder, fishing net, buoys, lantern |
| Driftwood | one stick | more branches, knots, seaweed, barnacles, shells |
| Smugglers' crates | plain crates | skull stencil, bottles, lantern, spilled coins, tarp |
| Planter | ball bushes | real blossoms, longer trailing vines, carved rosettes, feet |
| Hedge | flat box | rounded clipped form, denser leaves, stems, stone edging |
| Palm | smooth trunk | leaf-scar rings, dead frond skirt, bigger coconuts, base stones |
| Rocks (3) | faceted blobs | rock strata, cracks, moss caps |
| Lion | no face | mane tufts, eyes, nose, mouth, claws, plinth carving |
| Column | good | scrolled capital, carved collar, climbing ivy |
| Sun lounger | flat | raised backrest, wheels, rolled towel, drink, sunglasses |
| Parasol | good | ribs, scalloped edge, finial, side table with drink |
| Car | good | wipers, wheel spokes, exhaust, grille badge, bumper over-riders |
| Party terrace set | plain walls and confetti | bunting, balloons, party hats, streamers, corks, bottles, flamingo float |
| Always-there litter | pebbles and leaves | grass tufts and daisies |
| Ruin set | shards only | frozen balloons, hats, confetti, ember streaks, snapped bunting |

## Indoors

| Model | Looked like | Plan |
|---|---|---|
| Palms in pots | sparse | soil, more fronds, painted pot band, saucer |
| Banquet tables | good | cake, roast platter, fruit, napkins, forks, flowers |
| Dining table | good | roast, food on plates, napkins, candle glow |
| Bar | plain top | beer taps, shaker, cocktails with lemon, towel, under-counter glow |
| Back bar | good | mirror, crown moulding, neon "1000", hanging glasses |
| DJ booth | quiet front | equaliser lights, headphones, record crate, cables, speaker cones |
| Suits of armour | good | shield with crest, tabard, rivets, gauntlet cuffs |
| Four-poster bed | open top | canopy cloth with fringe, blanket fold, carved footboard |
| Billiard table | good | rail diamonds, striped balls, chalk, side pockets |
| Kitchen island | bare | sink and tap, knife block, fruit bowl, hanging towel, bread |
| Grand piano | good | pedals, gold trim, candelabrum, wine glass, loose music |
| Bookcases | good | bookends, busts, globe ornament, leaning books |
| Wardrobe and desk | plain | mirror, clothes peeking, quill and ink, letters, drawer |
| Wine racks | good | chalk tags, cobwebs, broken bottle and puddle |
| Wine barrels | good | stencilled year, wine puddle, wedges |
| Roof slab | good | bent weathervane, broken gutter, splinters |
| Fallen chimney | smooth brick | individual brick courses, soot, broken pots |
| Roof truss | good | iron plates and bolts, splintered ends, dangling cable |
| Time machine | good | copper pipes, gears, dials, lever console, coil glow |

## Weapons

Parts are welded onto each gun in game (`weapon-detail-geo.ts`), so they wear its skin. Nothing sits where a hand holds.

| Model | Looked like | Plan |
|---|---|---|
| AK-47 | no selector lever, smooth magazine | long selector lever, charging handle, rear sight notch, magazine ribs, cover ribs, sling swivel, muzzle collar |
| M4A1 | bare upper receiver | forward assist, brass deflector, dust cover, charging handle, bolt catch, selector, rounds-left windows, stock latch |
| MP5 | plain stock and receiver | sling loops, knurled rear sight, butt pad ridges, optic claws, pins, deflector |
| Desert Eagle | nothing under the barrel | accessory rail, magazine release, takedown lever, front dot, slide serrations |
| AWP | plain butt and scope | spare rounds on the butt, knurled turrets, focus rings, sling loops, rear monopod |

## Grenades

Added in game on top of the models (`grenade-detail.ts`); the model files are not touched.

| Model | Looked like | Plan |
|---|---|---|
| M67 frag | good, one colour | yellow band, safety clip round the neck |
| M84 flash | hard to tell apart in the dark | blue bands, secondary triangle pin |
| M18 smoke | dark lettering | white top ring, readable WHITE SMOKE stencil |

## Pickups

| Model | Looked like | Plan |
|---|---|---|
| Floor weapon pad | a soft orange square | steel plate, lit rim and arrows, one colour per gun, slow pulse |
| Stand-in gun (before the real one loads) | four boxes | grip, rail, front sight, muzzle |

## Set pieces

| Model | Looked like | Plan |
|---|---|---|
| Bomber (flying and frozen) | plain tubes and slabs | blades, cockpit frames, turrets, roundels, windows, aerial, wing lamps, bay doors |
| Bomb | ball with fins | fin ring, nose fuze, lifting lug, rivets, second band |
| Brass clock | face and ticks | minute marks, seconds dial, push buttons, hanging loop |
| Clue props | bare boxes | clock cases, toy props and wheels, chair cushion, frame corners, candle and quill |
| Doors, gas bottles, valves | plain | hinges and kick plates, collars, labels and chains, gauges and flanges |
| Chandelier and fires | sparse | crystal swags, charred boards and embers |
| Zip line | a red bar | pulley wheels, hangers, post plates |
| Room items | good, a few bare | candles, cherries, pot rims, pigeon feet, deckchair stripes, bottle shapes, mast rungs (`life-trim.ts`) |
| Stand-in bot guns | few boxes | selector, sights, slings, bipod |
| Vault ceiling beams | flat bars | stiffeners and bolted plates |
| Vault brick cover | plain boxes | capstones, stone grit along every wall |
| Vault rubble | smooth chunks | rougher broken shape |
| Vault braziers | already detailed | kept as they are |

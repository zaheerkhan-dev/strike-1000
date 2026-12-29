# STRIKE 1000: test list for The Long Second

Paste this into Gemini. Run the game with `npm run dev`, pick **The Long Second**.
For every problem, write: what you did, what you saw, what you expected, and any console error.

## Start here
- [ ] Old map (Sandstone Vault) still plays as before.
- [ ] 11 bots or fewer: road and beach are shut. No way out of the small map, nothing floating or half-built at the shut doors.
- [ ] 12 bots or more: road, beach and zip line are open.
- [ ] Frame rate on the big map with 19 bots, on each graphics setting.

## The story
- [ ] Siren: sun gets dimmer, red beam sweeps, plane passes, piano sound at 5 seconds.
- [ ] Bomb: people in the house die, blast freezes halfway, three time slips, finale.
- [ ] Walk every floor after the bomb. Look for places you get stuck or fall through.
- [ ] Best-play replay at the end, and "Save best play video" plays back smoothly.

## Rooms (before the bomb)
- [ ] Hall: coats on a chair, one shoe on the stairs.
- [ ] Ballroom: scuff marks; shooting near the mic gives an echo.
- [ ] Dining room: name cards show real player names, bitten cake, wobbling jelly.
- [ ] Kitchen: smoking pan, fridge drawings, running tap.
- [ ] Library: ladder, chess board, globe spins when shot.
- [ ] Side doors: ferns, butterflies, dripping can. No glass sheets in front of them.
- [ ] Upstairs: four portraits, one helmet that turns to you, steaming tea, billiard balls that roll, curtains.
- [ ] Roof: pigeons fly off when someone gets close (bots come to look), deckchairs.
- [ ] Nothing floats, sinks into a floor or sticks through a wall.

## After the bomb
- [ ] Glass hanging where the dome was; walking through it chimes.
- [ ] Floating plates, peas, books, frozen tap water, curtains blown outward.
- [ ] Piano, dinner table and chandelier stuck in the air over the floating path.
- [ ] Drops around the frozen wave; shots through the wave do half damage.
- [ ] Rubble you walk into jumps, then stops mid-air.

## Rules
- [ ] Teammates have a white arrow above the head; it does not show through walls.
- [ ] Enemies have a thin blue edge; teammates do not.
- [ ] Flash grenades are shorter under open sky.
- [ ] Smoke pours down a nearby stair, and drifts a little before the bomb.
- [ ] Bodies float in the pool.
- [ ] Bots go around Stopwatch bolts hanging in the air.
- [ ] Bottles tip over when you walk into them.

## Modes and extras
- [ ] TDM, Elimination, Free For All.
- [ ] Night, and each silly mode: Stopwatch, Moon, Broken, Bomb 1st.
- [ ] Seven clues, the red book, the hidden room, the rewind ending.
- [ ] Music slows down as the bomb gets near (listen with sound on).
- [ ] Phone or touch screen: all buttons work.

## New model details
- [ ] Frame rate on both maps, with the FPS counter on (the models got much more detailed).
- [ ] Each gun, hip and aimed, reloading: no new part pokes through a hand (look at the thumb on the M4 and Deagle).
- [ ] New gun parts keep their look when you change skin.
- [ ] Grenades: the pin still pulls and the lever still flies off.
- [ ] Weapon pads sit flat, one colour per gun, and stay put when the gun is shot away.
- [ ] Vault: capstones on low brick walls, stone grit along walls, bolts on the ceiling beams.
- [ ] Mansion: bomber, clue props, clocks, doors, zip pulley, candles, pigeons. Nothing floating.

## Environment remake (The Long Second)
- [ ] Walk the whole map: no model sticks out past its collision, nothing blocks a path that used to be open.
- [ ] Shooting and hiding behind vehicles, rocks and furniture matches what you see.
- [ ] Frame rate on a weak or integrated graphics PC, with low and high quality settings (tested only on an RTX 4060 Ti).
- [ ] First load time: the map models are now about 19 MB.
- [ ] After the bomb: tower, broken roof, doors and debris look right from inside the house.
- [ ] Doors open and close cleanly and the handles move with the door.
- [ ] Beach, road, lawn and the view over the walls have no floating or flickering bits.
- [ ] The second map (Sandstone Vault) still looks and plays the same.

## Car physics, balloons and the falling house
- [ ] Get out at full speed: the car rolls on, slows by itself, and hurts whoever it hits. Same when you die at the wheel.
- [ ] Your own empty car can hit you, but not in the first second after you get out.
- [ ] Drift: steer and tap Space with W held. It stays sideways on the throttle and comes back when you let go or steer against it.
- [ ] Balloons (lanterns and doors): a hit bursts it, a hit on the string sets it free, a blast bursts those close by.
- [ ] Bomb: walls break apart, fall and lie still; nothing hangs in mid-air by mistake or blocks a doorway.
- [ ] Frame rate in the ten seconds after the bomb, on low settings too.

## Fair bots, long fuses, breaking glass
- [ ] First time in a car: no stutter. Getting out: the view glides to your feet, no jump, also at speed.
- [ ] Door kick (F at a shut door): knee up, heel lands as the door flies open, foot goes down in front.
- [ ] Panes crack from the bullet hole, fall in pieces, lie flat on the floor; a few teeth stay in the frame. Car windows go to crumbs.
- [ ] Frag blows 6 s after the throw, flash after 3 s, smoke when it lies still. A long throw lands before it blows.
- [ ] Red mark on a live frag within 12 m, on the screen edge when it is behind you. Bots run from it.
- [ ] Bots on medium and up sometimes throw a frag where they last saw you; never two at once.
- [ ] Easy, medium, hard and pro each feel clearly harder than the one before, and none of them kills you the moment you are seen.

## Shotgun, knife, fire bomb, supply drop
- [ ] Shotgun (6): pump after each shot, shells go in one at a time, firing stops the reload. Left hand sits on the pump, fingers hold the shell.
- [ ] Shotgun damage: deadly up close, weak past 20 m. Bots with it come closer first.
- [ ] Knife (Q, also X or 0): left click slashes, right click stabs, a stab in the back kills. Wrist and arm angles look natural, also on your body in replays.
- [ ] Knife: faster running, bots do not hear a miss, no ammo shown.
- [ ] Fire bomb (B or G): breaks on landing, fire spreads on the floor only, burns about 7 s, smoke puts it out, bots run out of it and go round.
- [ ] Fire is not too bright and does not cost many frames.
- [ ] Supply drop (mansion): plane after about 50 s, crate by parachute, E opens it, bots go for it too. Shoot the parachute: it falls fast.
- [ ] Every key: guns 1-6, knife Q, grenades 7-9 and B, G, mouse wheel (guns only). Touch buttons reach all of them.

## Keys, butterflies, parked cars and phones
- [ ] Q brings the knife out from any gun or grenade; Q again brings the same gun back.
- [ ] Butterflies are spread over the hedges, trellises and planters, fly about and land. None fly through walls.
- [ ] No car starts in or against a wall, before or after the bomb. Car corners stop at walls when you drive into them at an angle.
- [ ] A car left jammed against a wall is back at its parking place later, and you never see it jump.
- [ ] Phone: enemies look clearly bigger than before, with a red tint and a red mark. No mark through walls or smoke.
- [ ] Phone: view slows and follows near an enemy, and never moves when both thumbs are off. Try Soft, Strong and Off.
- [ ] Phone: slow drag aims finely, a flick turns you round. View Width and Auto Fire in Touch settings work.
- [ ] Phone: no buttons overlap on a small phone, a long phone with a notch, and a tablet. All five layouts and the editor.
- [ ] Phone: tap a gun to hold it, tap the held gun for all guns. Knife, grenades, handbrake in the car. Push up to the runner to keep running.
- [ ] Phone: sharp picture and still smooth on a middling phone.

## Phones: icon buttons, weak phones, no freezing

- [ ] Every button is an icon, no words. The open, kick, get in and get out buttons all work when tapped.
- [ ] Joystick stays put while the thumb moves, and is easy to run and stop with.
- [ ] Car: gas and brake left, steering right, handbrake, camera and exit all work with two thumbs.
- [ ] Death screen and the small map can be tapped.
- [ ] A phone that never opened the game before: pick any map, the clock runs and bots move.
- [ ] Oldest, cheapest phone you can find: both maps load, no freeze after Tap to deploy, playable for a whole match.
- [ ] Weak phone: far guns, small items and shadows look plainer but nothing important is missing.
- [ ] Close the browser during loading, open again: the game starts, maybe in lighter graphics. Changing Graphics resets that.
- [ ] Computer: graphics look the same as before.

## Speed and the joystick after respawn

- [ ] Phone: die with the left thumb still down. You walk on by yourself when you are back, and the stick never disappears.
- [ ] Phone: put the thumb down in the very moment you come back. You can move at once.
- [ ] Old phone and weak PC, The Long Second: smooth in the garden, at the pool, driving, and through the bomb.
- [ ] Weak PC on High: after some seconds of lag the game goes simpler by itself, and starts that way next match. Picking graphics by hand sets it back.
- [ ] Doors, bottles, cups, chairs and lamps: nothing missing, doubled or left behind when it moves, breaks or is kicked.
- [ ] Soldiers from close to far: no jump when they turn simpler. Through the scope they are detailed.
- [ ] Trees, palms and cars far off: nothing blinks or vanishes.
- [ ] `npm run perf` and `npm run perf -- balanced` say ok everywhere.

## Browser shortcuts while crouching

- [ ] Chrome or Edge on a computer: the match goes full screen. Hold Ctrl and press W, T, N, R and the numbers: you stay in the game.
- [ ] Esc opens the menu, and holding Esc leaves full screen. Resume goes back to full screen. Alt+Tab still works.
- [ ] Settings, Full Screen off, or Firefox: Ctrl+W asks before leaving a running match.

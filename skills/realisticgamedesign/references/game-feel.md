# Game feel

Why one game feels like a game and another like a moving picture: every action gets an answer, at once, in more than one sense. This works with boxes
too, which is why it cannot be left for the end.

Contents: [Three layers](#three-layers) · [Control](#control) · [Answers](#answers-to-actions) · [Camera](#camera) · [Sound](#sound) · [Loop and goal](#loop-and-goal) · [Comfort](#comfort)

## Three layers

1. **Control:** the character does what the hand means, within a frame.
2. **Answer:** the world reacts to it: motion, light, particles, sound, vibration.
3. **Meaning:** the reaction says something: it hit, it is nearly broken, you are in danger, that was the right way.

Build them in this order. An answer cannot repair mushy control.

## Control

| Rule | Value | In the kit |
|---|---|---|
| Input to motion | next frame; animation follows, it never delays | `createWalker`, `createAnimator` |
| Acceleration | full speed after 0.1-0.15 s, stop a little faster | `createWalker` |
| Coyote time: jump still works after leaving the edge | 0.1 s | built in |
| Jump buffer: jump pressed just before landing counts | 0.12 s | built in |
| Short press, short jump | cut the upward speed when the key is released | built in |
| Falling faster than rising | gravity 1.3-1.6 times on the way down | built in |
| Generous hits | player's hit box 10-20 % smaller than the picture, targets larger | yours |
| Aim help on touch and gamepad | slow down over a target | yours |

## Answers to actions

One call for the whole answer, or the parts alone:

```js
const feel = createFeel(stage, { heightAt }); feel.sound = createSound();        // sound after the first click
feel.impact(point, 0.7, { kind: 'spark', dir, sfx: 'clink' });                    // shake, freeze, particles, sound, rumble
feel.hitStop(0.05); feel.shake(0.4); feel.punch(4); feel.recoil(1.5);              // seconds, 0..1, degrees
feel.squash(object, -0.3); feel.burst(point, 'dust'); feel.flash('#a01010', 0.5); feel.pop(scoreElement);
person.animator.onStep = (p, speed, left) => feel.step(p, { yaw, speed, left, surface: 'grass' });   // dust, print, sound
```

The style of the game scales these: `stage.look.feel = { shake, stop, squash }`. A toon game squashes twice as much, a dark one shakes more and squashes less (styles.md).

Particle kinds: `dust smoke splash chips leaves spark ember magic`.

| Event | Answer |
|---|---|
| Step | sound that fits the ground, a little dust, a print in soft ground, a slight dip of the camera |
| Jump, landing | stretch by 8 %, squash by 10-25 % with the falling speed, dust ring, thud |
| Light hit | 0.03-0.05 s freeze, small shake, sparks or chips, white flash on the target |
| Heavy hit | 0.08-0.12 s freeze, shake 0.6, view widens for a moment, bass, pieces fly |
| Shot | recoil 1-2°, muzzle light for one frame, shell, smoke, echo |
| Pickup | the thing flies to the player, rising tone, counter jumps |
| Damage | red veil at the edge, short dip in the music, heavier breath at low health |
| Goal | half a second of slow motion, light, chord; then silence |

Three answers per event are enough; more turns into noise. Size follows meaning: when everything shakes, nothing is important.

## Camera

- On a spring, a little behind the player, looking ahead in the direction of travel (`createChase`).
- It never passes through walls and hills; it moves closer instead (`solid`, `heightAt`).
- FOV 55-60 at rest, 5-8° wider at full speed. That is most of the feeling of speed.
- Give important things room: frame the goal for a second when it appears.
- Never take the camera out of the player's hand without a reason.

## Sound

Half of the feeling, and most forgotten. For a first version: wind or room tone, steps that match the ground, one sound per action, one distant sound that repeats irregularly. Vary the pitch by ±10 %, or
steps sound like a machine. Close things louder and duller far away. `createSound()` makes wind, water, rain, steps and impacts without files.

## Loop and goal

Realistic graphics raise expectations. Before polishing, the game needs:

- one verb that is fun without any goal (walk, drive, throw, cut)
- a goal visible on the first screen
- a reason to look around: something glints, smokes or moves over there
- success and failure that are clear without text
- a second of rest after every peak

## Comfort

Offer switches for shake, motion blur, FOV and flashes; `feel.comfort` 0..1 scales all camera effects and follows the system setting "reduce motion". No flashing faster than three times a second. Text readable from a sofa, colours never the only signal.

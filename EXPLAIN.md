# Understand better-ocr well enough to answer questions

## The idea in one breath
Scanners capture the ink, but optical character recognition (OCR) can still mistake a handwritten p for an n. better-ocr shows which strokes change the reading and searches for the smallest smooth bend that works on your own ink. It reads lowercase letters drawn one at a time, cannot scan pages or photos, and has no demonstrated advantage over other OCR products.

A normal network answers "what letter is this?". better-ocr also asks the reverse: "how would this ink have to move for you to say a?", and takes the smallest smooth answer.

## The four parts
1. **Reader.** A small convolutional network. It gets a 24 x 24 grey picture of one letter and returns a score for each letter, plus "not a letter".
2. **Soft pen.** Each of 64 points along the strokes leaves a small round blur. Because a blur changes smoothly when a point moves, we can compute how each pixel changes when each point moves. A hard black-and-white drawing would give no such slope.
3. **Bend.** Training a network changes the weights and keeps the picture fixed. better-ocr keeps the weights fixed and changes the ink. Same calculus, other end.
4. **Leash.** Each stroke can only move along six slow waves (cosines), and movement costs. Strong costs are tried first, then weaker ones, so it stops at the first small bend that works. "Smallest" means smallest among the settings tried, not a mathematical minimum.

## Questions a judge may ask
**Isn't this an adversarial example?** That is the main risk. An adversarial change fools one network and means nothing to others. So two other models, of different kinds and with no part in the bending, read the same letters. Both models improved, but a trick can transfer between models. On the 50 fixes, the models read 15 and 15 correctly before, 16 and 15 with random bends of the same size, and 25 and 31 with better-ocr’s bends.

**Who are the judges?** A support vector machine looking at stroke directions, and a forest of decision trees looking at coarse ink density and shape. They trained on the same 40 writers as the reader, but never saw the reader or the bends. All results are on 20 other writers.

**So people can read it better?** Not shown. It would take a test with people.

**Why not call a large AI model?** It could say "close the top of the a", but it could not compute which points to move and by how much, and your writing would leave your device.

**Why not swap in a neat letter?** Then it is no longer your handwriting, and the difference tells you little about what to change.

**When does it fail?** When a stroke or dot is missing, or the shape is too far from the target. It then says so and offers a guide.

**Can it give bad advice?** It did. An a with a tall stem came back with a wavy stem. Now the page checks the height against the ruled lines, says "Too tall" and shows a clear a. A straight stroke may only shift, tilt or change length, and better-ocr rejects a bend if it adds more than 25 degrees of turning to any stroke. Small wobbles can still pass.

**What data?** UJI Pen Characters v2: 60 writers, two samples per character, public, CC BY 4.0. Lowercase only: 2,080 letters for training and 1,040 for testing.

**What was hardest?** [YOU: your own answer]

## Words worth knowing
- *Gradient*: which way, and how strongly, a result changes when you nudge an input.
- *Held-out writers*: people whose writing was kept away from training, so the score reflects strangers.
- *Baseline*: the plain comparison, here a random bend of equal size.

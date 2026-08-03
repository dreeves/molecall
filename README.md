Hosted at https://molecall.com via Render.com

CHANGELOG

2026.08.02 Fable up-spruces it
2025.06.25 Added an AI image
2025.06.24 Put it on GitHub
2018.10.20 Registered the domain molecall.com
2016.10.22 Original version on Glitch? Maybe not this early, not sure.


Previously:

Add in bright red to the bottom right corner of the image:
"Disclosure: This image (but none of the surrounding words) is AI slop"

Let's try 3 cursor blinking states:
0. Blink three times on page load just for fun (this is the status quo and seems good).
1. Blink normally when exactly one person has clicked role-reveal, so you're one multiple people being waited on.
2. Blink fast when everyone has clicked role-reveal except you.

Next:

1. See the TODOs in index.html and the "contexts" field in the locations database. 
Implement the checkboxes and the logic to exclude locations from the set we sample from when choosing a location.
The idea is that, unless someone has joined the game with the checkmark for context X checked, locations that marked as having context X will be excluded.

2. Idea for the best of both worlds for the simplicity of just going to molecall.com and playing vs allowing simultaneous games:

First, redirect molecall.com to molecall.com/main

Next, any URL like molecall.com/slug should be a distinct game and everyone hitting that URL should have everything work exactly like it does now. 

Finally, in the "Game in progress and you missed it!" box, add "Start a new game at molecall.com/_____" with a box that lets you type a slug and button that says "Go".
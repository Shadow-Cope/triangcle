Gravity gun example for Triancle's Games API.

1. Add a Folder named **Grabbable** under Workspace.
2. Put the props you want players to grab inside it and turn **Anchored** off.
   Welded props work too; every connected part must be unanchored and inside
   Grabbable. Keep the whole prop within an 8-stud box around its assembly root.
3. Add a **Script**, switch it to **Code**, and paste `Server.lua`.
4. Add a **LocalScript**, switch it to **Code**, and paste `Client.lua`.
5. Press Play. Left-click a nearby prop to pick it up. Aim with the mouse/camera
   and walk normally. Click again or press **Q** to drop it.

Pickup range is 18 studs and the default holding distance is 8 studs. The constants
at the top of the scripts control range, speed, timeout and simultaneous grabs.
The server validates range, folder membership, anchored state, exclusive ownership,
assembly size and obstacles. It moves the prop for everyone and restores collisions
and gravity on release, death, disconnect or an input timeout. There is no throw
action in this example.

The example uses these Games API additions:

- `game.onPointerDown(function(part, hitPosition) ... end)` — LocalScript callback
  for a left click on the 3D viewport; `part` is nil when clicking empty space.
- `game.pointerRay()` — LocalScript cursor ray, returning origin and direction
  Vector3 values; pointer lock uses the screen center.
- `part.Id` and `game.getObject(id)` — stable scene instance IDs and lookup.
- `game.getAssemblyParts(part)` — server query returning the root first, followed
  by its connected parts.
- `game.raycast(origin, direction, distance, ignore, clearance)` — server query
  against the authoritative collision boxes. `ignore` accepts a part or a list;
  optional Vector3 clearance performs a padded box sweep. Returns nil or a table
  with Part, Position and Distance. Direction is normalized automatically.

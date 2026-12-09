# User guide

tracepoint is a shared workspace for drawing over point clouds: one server holds the projects, the scans and the
drawing, and everyone works in a browser. This guide is for both kinds of account. Everything only a master can do
is shown in **red** in the app, and its section here is marked *masters*. The app speaks English and Slovak (View
menu, or the sign-in window); Slovak names are given in brackets where it helps. Running the server: see
`docs/INSTALL.md`.

## Accounts and signing in

- **Master** (Hlavný): sees every project, adds scans, draws work areas and gives them to workers, manages accounts
  and layers, cleans and classifies clouds, empties the bin.
- **Worker** (Pracovník): sees only the projects they are added to, and works only inside their own work areas: the
  cloud inside the area and the drawing in and around it. Workers have no whole-project view, no Project panel and no Work
  areas panel.

The first master account is made by the installer, which asks for its user name and password (when it ran without
a terminal: with the setup code it printed, also in `setup-code.txt` in the data folder). After that a master adds people under **Users** (Používatelia) on the projects page: user name, name,
password and role; there a master can also rename an account, set a new password, change the role or switch an
account off (Active). Anyone changes their own password in **Project → Change password…**.

**First time on a computer**: open the address you were given (`http://…:3400/`). The page asks you to run
`trust-tracepoint.cmd` once (Windows asks whether to install the certificate: Yes), then restart the browser; from
then on the address goes straight on to the secure (https) app. A sign-in lasts 30 days on that browser, but ends after 7 days without use. A password has at least 10 characters and must not contain the user name. Everything you draw is saved on the server at once: there is no Save button.

## Projects

The projects page shows every project you may open as a card with its clouds from above (north up), the number of
scans and points, and the date. The picture is drawn again after a scan is added or changed. Click a card to open
the project. **Guide** (Návod) opens this guide in its own tab, in the app's language (`/guide` in English, `/navod`
in Slovak; both open without signing in). The tracepoint logo at the top left always leads back here; the small
number next to it is the version.

*Masters* see more on the projects page:

- **New project** (Nový projekt): name and description.
- **Users**, **Bin** (Kôš) and the project's menu: **⋯** on its card, or a right click on it: Open, Work areas…,
  Rename…, Assign users…, Clean noise…, Classify…, Export point cloud…, Denser display…, Delete….
- **Assign users**: ticked workers see the project in their list and work only in the work areas given to them.
  Masters always see every project.
- **Delete**: type the project's name to confirm. The project goes to the bin with its scans, and can be restored
  from there until the bin deletes it for good.

## Adding scans (masters)

Open the project and choose **Point cloud → Add scans…** (Mračno bodov → Pridať skeny…), or **Add scans** at the top
of the Project panel.

- **LAS / LAZ files**: the scan's files in their national-grid coordinates (S-JTSK stays negative, as uploaded).
  Several files can form one scan, e.g. the tiles of one flight. Add separate flights or scanner runs as separate
  scans.
- **Scan name** (from the file name when there is one file) and **Scan type**: Drone, SLAM, Terrestrial or Other.
- **Do you have the photos for this scan?** Answer **Yes, choose the folder…** or **No photos** (see *Scan photos*).

The same scan cannot be added twice: when a scan of the same name, or the same file (name and size), is already in
the project, the dialog says which one and will not upload. Delete the old scan first if the new one replaces it.

The upload runs in the background and shows in the Project panel with percent, speed and time left; click it for
the details or to cancel. **Keep the tab open until it ends: closing or reloading the tab stops the upload.** Each
scan is then converted for the viewer, one after another (the status shows in the Project panel). Click a scan for
its details and conversion log. Each conversion first works out the points' normals for **Shading** ("normals for
shading" in the status), which adds a few minutes to a large scan; if that is not possible (too little disk space),
the scan converts without them. Scans from before version 1.1 get their normals once in the background, one at a
time after any other work: they stay viewable meanwhile, and the Project panel shows "Ready · adding shading" with
the progress or "Ready · shading queued". A failed conversion can be retried; a scan can be renamed or deleted (**⋯**). You
can add scans at any time: they show in the work areas they overlap as soon as they are converted.

## Scan photos (masters)

The Lixel K1 takes two fisheye photos at every spot; Lixel Studio keeps them in the scan's result folder
(`FINISHED\<job>\P2\ResultData<scan>_0\<scan>`, the folders `images\camera_0` and `images\camera_1`, with their
positions in `img_traj.csv`). tracepoint sends them at full size (4000 × 3000 px), the sharpest the photo view can be.

A scan's photos are chosen in two steps: first its **images folder…**, then **img_traj.csv…**, the file beside that
folder. Choose the images folder itself, not a folder above it: the browser lists every file in the folder you choose
before tracepoint sees any, and a job folder holds tens of thousands (Lixel Studio's perspective views are three
times as many as the photos), which can stall or even crash the browser. Choosing the scan's whole result folder also
works, just more slowly; img_traj.csv is then found by itself.

- When adding a scan, answer **Yes, choose them** and choose the two; the photos go up after the scan.
- **Photos** (Fotky) at the top of the Project panel lists the project's scans with what the server already has;
  choose the photos for the scans to send and press **Upload photos**. The camera button on a scan's row does the same
  for that one scan.

Before anything is sent, tracepoint checks that the photos are the ones img_traj.csv lists and that they were taken
on that scan (within 30 m of its cloud), so another scan's photos are refused. The browser asks once to allow reading
the folder; only the photos are read, never the scan files. Photos wait while a scan is being uploaded or converted and carry on by themselves after.
Choosing a folder again sends only what the server does not have yet, which also finishes an interrupted upload. A
scan's row shows how many photos it has (orange while some are missing). Photos stay with the scan in the bin.

> The photos are laid onto the cloud with this scanner's own lens calibration, built into tracepoint. Photos from
> another K1, or from this one after a service, may sit slightly off the cloud; tell whoever runs the server.

## The screen

- **Top bar**: the logo (back to the projects), the version, the project or work area, and the menus **File**,
  **Edit**, **View**, **Draw**, **Modify**, **Calculations**, **Point cloud** (masters) and **Project**. At the right:
  light / dark theme, **full screen**, your name and role, sign out.
- tracepoint opens in the **simpler interface**: the main tools are named under their icons, the command line is one
  bar under the 3D view, the Point cloud panel shows the everyday settings (the rest under **Advanced**), and the
  Point cloud and CAD panels start closed (**View → Windows** opens them). A four-step tour shows the basics the
  first time; **View → Show the tour again** repeats it. **View → Classic interface** brings back the previous
  layout with every toolbar and panel; each interface keeps its own layout.
- **Full screen** (the button, or **View → Full screen**) hides the browser's tabs and address bar; the same button
  or `Esc` brings them back. `F11` does the same, and there `Esc` stays free for cancelling a command. For tracepoint
  in its own window, like a program: in Chrome or Edge, install the page as an app from the browser's menu.
- **Toolbars** below it, like QGIS: **Navigation** (select arrow, hand), **Draw**, **Modify**, **Measure**, **Point
  cloud** and **Project** (masters). Drag a toolbar by its dotted grip to move it; in a narrow window they wrap onto
  a second row. Right-click the toolbars, or **View → Toolbars**, to switch each one on or off.
- **3D view** in the middle. The blue **i** at its bottom left is the **symbol key** (značkový kľúč, STN 01 3411): the
  map symbol codes and their names (313 jednotlivý strom, 527 dopravná značka, …); type a code or part of a name. The
  buttons at the bottom right are Google Maps, Street View, photo spots and the north arrow; the cube at the top right
  is the clipping box (masters).
- **Panels** docked around the 3D view: on the left **Project** (masters), **Layers** and **Work areas**; on the right
  **Properties**, **Point cloud**, **CAD** and **Tool**; at the bottom the **Command line**. Drag a divider to resize,
  drag a tab onto another panel to put it there, or onto an edge to split. **×** closes a panel; **View → Windows**
  opens it again, and **View → Windows → Reset panel layout** puts everything back (the toolbars too). A tab too narrow
  for its name shows it shortened; hover it for the whole name.
- **Status bar** at the bottom: the coordinates under the cursor, the snaps, Q-LOCK and F8, messages such as
  "export ready" (errors pop up instead), the current layer (click it for the Layers panel), the project, the network
  traffic and whether you are online.

## Moving around

| | |
|---|---|
| Left drag (hand) | orbit around the point under the cursor |
| Middle drag | pan |
| Wheel | zoom toward the cursor |
| Double-click | fly to the point under the cursor |
| `Ctrl+R` | the whole project in view (View → Reset view) |

The north arrow at the bottom right shows where north is. **View → Top view** looks straight down once. The
**top-view lock** (the plan button on the Point cloud toolbar, or **View → Lock to top view**) keeps the view straight
down, north up, like a plan: left drag then pans instead of orbiting. Click again to unlock.

**Google Maps here** (`Ctrl+M`) shows Google Maps, satellite and close in, at the point under the mouse.
**Street View here** (`Ctrl+Shift+M`) opens Street View there, looking the way the 3D view looks; when the scan has
photos it opens where the scanner went nearest (within 40 m). Street View is off while the view is more than 25 m
above the surface. Both use one map window: move it to a second monitor once and later views appear there. If
nothing opens, allow pop-ups for tracepoint in the browser. The position is converted from S-JTSK to GPS to about a
metre.

## Photos in the 3D view

Where a scan has photos, orange balls along the scanner's path (about every 3 m) mark where they were taken (a worker sees
those taken inside their own work areas); the one
under the mouse lights up blue. Click it and the view glides into it: the photos cover the whole view all round,
see-through over the cloud and under your drawing.

- Drag to look around, the wheel zooms, a click on the picture walks to the spot nearest that point, `←` `→` walk
  along the path, the slider at the top sets how see-through the photos are, `✕` or `Esc` leaves the spot.
- **Photo here** (`Ctrl+I`) goes to the spot nearest the point under the mouse, facing it. **View → Photo spots**
  (or the balls button) hides or shows the balls.
- Draw and snap as usual meanwhile: the points are still under the photos (while a drawing tool is on, a click places
  a point instead of walking).
- Photos sit on the points to about 1–2 cm a few metres away (the scanner's own photo positions); walls close by can
  be a centimetre or two more. Looking back you see the person carrying the scanner.

## Drawing

Type a command in the command line and press `Enter`, or use the **Draw** menu or toolbar. A right click works as
`Enter`, `Esc` cancels, `Backspace` in a polyline drops the last vertex.

| Command | |
|---|---|
| `PO` | point with a code (618, 527, …) |
| `PL` or `3P` | 3D polyline; `Enter` finishes, `C` closes |
| `CI` | circle: centre, then radius |
| `IN` | intersection: click two lines, a point where they cross in plan, also on their extensions (height along the first line) |
| `U` / `REDO` | undo / redo your own steps (`Ctrl+Z` / `Ctrl+Y`) |

The **Tool** panel shows the active tool. For points it holds the **Point code**: each point gets the next of your
own numbers (your block: 10001…, 20001…) and this code, and the code stays for the next points. With **Points at
vertices** ticked, every vertex of a new polyline also gets a point (numbered, without a code: codes are for single
points only).

## Snapping and drawing aids

All in the status bar:

- **Snaps**: PNT (a cloud point, its height averaged from the points around it), END, MID, CEN, NEA, PER, INT. Each
  switches on or off; `F3` switches them all. The snap's sign and name show at the cursor.
- **Q-LOCK**: hold `Q` to keep the height under the cursor; a faint blue plane shows that height through the cloud
  and the following clicks land on it.
- **F8**: polyline segments at 90° to the previous one.
- **LWT**: lines drawn as thick as their layer's **Lineweight** (Layers panel); off, every line is drawn alike.
- **Typed length**: while drawing, type a number and `Enter`: the next point goes that plan distance toward the
  cursor (for a circle: the radius).
- **Measuring at the cursor**: while drawing and moving grips, the plan length (d), 3D length (s), height difference
  (Δh) and slope from the last point to the cursor. Which ones show: **CAD** panel.

## Selecting and editing

- **Click** an object to select it; `Shift` adds, `Ctrl` removes, `Esc` lets go, `Ctrl+A` selects all.
- **Selection window** (the arrow, or inside a command): click empty space, then the second corner. To the right: a
  window, objects entirely inside. To the left: a crossing, objects inside or touching.
- **Grips**: the squares on a selected object's vertices. Click one, then its new place; points on that vertex go
  along.
- `Delete` deletes the selection.
- **Properties** panel: type, layer, lengths (2D, 3D), area of closed shapes, Δh, a point's number, code and X Y Z,
  who drew it. Change the layer or the points' code of the whole selection there.

## Modify commands

The **Modify** menu, the Modify toolbar or the command line, as in AutoCAD. Each command is one undo step; heights
are kept or interpolated; points on moved vertices go along.

| Command | | Command | |
|---|---|---|---|
| `M` | move | `TRIM` / `TR` | trim (click the parts to cut off) |
| `C` | copy | `EX` | extend |
| `R` | rotate | `BREAK` / `BR` | break between two points (the part that goes shows red) |
| `SC` | scale | `SP` | split at a point |
| `MI` | mirror | `JOIN` / `J` | join touching pieces into one polyline |
| `OF` | offset | `X` | explode a polyline into lines |
| `AV` / `DV` | add / delete a vertex | `MA` | match properties (layer) |
| `SS` | select similar | `ALL` | select all |
| `DI` | measure distance | | |

**Measure distance** (`DI`, the ruler), like AutoCAD's DIST: click points (snaps work). After each click the command
line shows the last stretch: map length **d**, 3D length **s**, height difference **Δh** and slope, and from the
second stretch on the totals. The measured line stays on screen with the values ticked in **CAD → Measuring at the
cursor** at each stretch. `Enter` or a right click saves it as a polyline on your personal layer **MERANIE** (made on
first use), with its values; a DXF export writes them as text next to it. `Esc` drops it.

## Volume and area

**Calculations → Volume** (`VOL`) and **Calculations → Area** (`AA`) measure over the scans shown; nothing is added
to the drawing. Click the corners of an outline (for a volume: on the ground around the pile), then `Enter` or a
right click; `Esc` cancels. The server computes on a grid of the points under the outline and the counted cells are
coloured in the view.

- **Volume**: the base is the plane through the clicked corners. It shows the volume above the base, below it and
  the net (above − below), the highest point and the deepest one, and with a **density** (t/m³, e.g. 1.6) the
  tonnes. A hole gives the material missing up to the base.
- **Area**: plan area, perimeter and the surface area over the scanned ground.

Cells without points are filled from their neighbours; the result says how much of the area that was.

## Comments and tasks

**Calculations → Comment** (`KOM`): click the point it is about and write (`Ctrl+Enter` saves, `Esc` cancels). Tick
**Task** to make it a task, assign it to someone and tick it **Done** when it is. Pins show in the 3D view: blue a
comment, orange an open task, green a done one. The **Comments** panel lists them (**All**, **Open tasks**, **My
tasks**); click one to fly there. Everyone in the project sees changes at once; a worker sees, adds and is told of
only those inside their own work areas, and a task can only go to someone who sees it.

## Layers

The **Layers** panel (the layers button, or the layer name in the status bar) is a table like AutoCAD's Layer
Properties Manager: a green tick on the current layer (new drawing goes there), **Name**, **On** (lightbulb),
**Lock** (padlock), **Colour** (AutoCAD colour number or a custom colour), **Linetype**, **Lineweight**,
**Description**.

- Click a header to sort (again: the other way; layer 0 stays on top). Click a row to select it; double-click makes
  it current. Click the lightbulb or padlock to switch; click the colour, linetype, lineweight or description (or the
  pencil) to change the layer.
- The buttons above: new layer, delete, make current, layer properties, export layers (an empty DXF with just these
  layers, to start a drawing in AutoCAD; also **File → Export layers**), and search.
- Project layers are shared. A worker's new layers are **personal**: seen by their owner and the masters only. A
  master can tick **Only for me (personal layer)** when making one.
- *Masters* can load the layer table of a DXF; it is kept in the **layer library**, from which a later project can
  take the layers it does not have yet.

## Import and export

The **File** menu.

- **Import DXF or TXT…**: from a DXF lines, points, circles and 2D/3D polylines (arcs become polyline pieces; texts and
  blocks are counted, not read), or a TXT/CSV of points (`number Y X Z code` or `number X Y Z code`, separator found
  by itself). A preview shows what is in the file first. DXF layers are kept or everything goes on one layer; a file
  without heights can be put at a height; points whose numbers exist can get new ones. One undo step.
- **Export…**: DXF (AutoCAD 2000) **3D** (real heights, 3D polylines) or **2D** (x and y only, Z = 0), with point
  labels (number, height, code); or TXT (points: `number Y X Z code`, 3 decimals) with a chosen separator. All
  visible layers, chosen layers, or only the selection. The whole drawing at once: **File → Export DXF 3D / 2D**.
- **Export point cloud (LAS/LAZ)…**: the points at full resolution in S-JTSK, with classes, colours and intensities.
  *Masters*: chosen scans (merged into one file), the inside of the clipping box, or the open work area; also from
  the projects page. *Workers*: the points of their work area. LAZ is about 5 to 10 times smaller than LAS. Only
  chosen classes can be exported (e.g. ground only, after classifying). The file is made on the server, appears in
  the dialog with a **Download** button and is kept for a day.

## Work areas

*Drawn by masters, used by workers.*

1. A master draws an area with the **Work area** button or `AREA`, like Polygon cleaning: click the corners over the
   3D view (dragging still turns the view, the wheel zooms). Each corner sticks to the cloud point clicked. Near
   another area's outline it takes that area's corner or a point exactly on its edge (a marker shows which), so
   neighbours share their border. `Enter`, a right click or a double click closes, `Backspace` takes the last corner
   off, `Esc` cancels. A selected closed polyline also becomes an area. Name, worker and colour. Areas never overlap
   (a shared border is fine), have at most 200 corners, and one worker may have several.
2. The area is **ready at once**: nothing is cut or rebuilt. Its view shows the project's scans with everything
   outside the area's outline hidden, through the full height. Scans added, cleaned or deleted later show the change
   in the area by themselves.
3. The worker opens the project and lands in their area (or chooses one) and sees only the cloud inside it and the
   drawing in and around it. Their browser loads the scans the area touches; picking, snapping and measuring reach
   only the points inside the area. Everything they draw or reshape must lie entirely inside the area (its border
   counts): the server refuses anything reaching outside, also typed coordinates and imports. Drawing in an area belongs to it; drawing of the whole project shows in every area it touches.
4. Masters see everyone's drawing live and the areas as coloured see-through blocks (the eye button on the Project
   toolbar, or the **Work areas** panel to switch single areas). Giving an area to another worker lets the new worker
   change everything in it, including the earlier worker's drawing.
5. **Editing an area** (masters): the pencil in the **Work areas** panel shows a handle on every corner and a **+**
   in the middle of every edge. Click a corner, then its new place (snapping as when drawing); a neighbour's corner
   on the same spot moves with it, so moving a shared border enlarges one area and shrinks the other. **+** adds a
   corner there (into the neighbour too when the edge is shared); a clicked corner and `Delete` removes it (at
   least 3 stay); a corner placed on its neighbouring corner merges with it (the status bar says so). **Move area**:
   a base point, then the target. Each step is saved at once; `Ctrl+Z` / `Ctrl+Y` undo and redo the outline
   changes (never your drawing), `Esc` cancels a move or ends editing. A change that would make areas overlap is refused. Drawing
   an area no longer touches goes to the area now covering it, or to the whole project; drawing still touching it
   stays. Workers see the new outline at once.
6. **Progress** on the Work areas screen: objects in the area drawn by its worker, changes in the last week, when and
   by whom the last change was (orange after 3 days), and small bars of the changes over the last 14 days.

## Who drew what, and when

- **Properties**, with one object selected, shows who drew it and when, and who changed it last. **History…** lists
  every change: when, who and what (drawn, shape or position, layer, code, deleted, restored). Workers see the
  history of objects in their area.
- In the history a master restores any earlier version, also of a deleted object (**Restore**). Restoring is the
  master's own change, so **Undo** (`Ctrl+Z`) takes it back.
- **Project → Recent changes…** (masters): the project's last 200 changes, newest first, also of one person only.
  **Show** selects and zooms to the object; **History…** opens its history.
- **View → Colours by author** (masters): every object in its author's colour, with a list of names bottom left.
  Click a name to keep only that person's drawing in colour; click again for everyone.

## The Point cloud panel

How the cloud looks, for you only (kept with your account). **Reset** at the top puts it back to the defaults.

- **Points**: shape (Square, Circle, Paraboloid), sizing (Adaptive or Fixed) and size.
- **Colour**: **RGB** (the scanner's colours), **Height**, **Intensity**, **Classification** (with a legend: untick a
  class to hide it, for you only; it stays hidden in RGB and the other colours too, where **Show all** brings every
  class back; scans never classified always show in full), and:
  - **Scan**: every scan in its own colour. Where scans overlap, a wall or kerb seen twice in two colours shows that
    the scans do not line up.
  - **Height** has two options. **Bands** (0.1 to 2 m) repeats the colours every band like contour lines, so kerbs,
    steps and slopes show as stripes. **From: Ground** colours the height above each scan's own ground surface
    instead of above sea level, so kerbs and low walls stand out on a sloping street. The ground surface is worked out
    on the server the first time (a minute or two per scan; the panel says so) and redone after a cleaning or
    classification.
  - **Time**: when each point was recorded, from the start to the end of each scan. Where you passed a place twice,
    two colours meet; two offset copies of a surface mean the scanner drifted.
- **Brightness**: lifts dark surfaces most, e.g. valve covers on a dark road.
- **Eye-Dome Lighting**: shades edges so shapes read better; strength and radius.
- **Shading**: as in 3Dsurvey, a surface gets darker the more it turns away from you, so walls, kerbs and roof
  slopes stand out even in RGB; **Strength** sets how much. On by default. It works on scans that have normals, which
  the server adds to every scan (see *Adding scans*); until a scan has them it shows unshaded.
- **Smooth edges**: smooths the edges of lines and points (on by default). Changing it reloads the page; switch it
  off if the view gets slow on a weak PC.
- **Cadastre → Parcels (C-KN)**: the parcel boundaries and numbers from the cadastre around the clouds (each scan's
  extent plus the chosen **Range**: 30, 100, 250 or 500 m, 100 by default), in cyan, corner to corner on the ground and drawn over the cloud, for orientation. The data is ÚGKK SR's (CC BY 4.0), an
  occasionally updated copy: not a survey basis, no owners. Off by default.
- **Background**: Black, Dark grey, Grey, White (plain tones keep the points' colours true: pick the one your points
  stand out on best), a dark **Gradient** lighter overhead, or **Theme** (follows light / dark).
- **Quality**: **Points on screen** (1 to 30 million; more detail needs a stronger graphics card) and **Detail further
  away** (×0.5 to ×4; higher loads the fine levels from further off). **Denser display** shows only when a master
  chose scans to densify (see below); each person can switch it off.

The stored cloud always keeps the scanner's full quality: these settings only change how much of it is drawn, and
how.

## The CAD panel

How the drawing looks and helps, for you only: the shape, colour (by layer or one colour) and size of drawing points;
point **labels** (number, code, height) and their text size; which values **Measuring at the cursor** shows; and the
crosshair size.

## Clipping box and cleaning the cloud (masters)

**Clipping box**: the cube button at the top right of the 3D view (also on the Point cloud toolbar and menu) shows a
box that hides the cloud outside it. Right-drag a side to move it, right-drag an edge to rotate; `Ctrl` + right-drag
moves the whole box, `Ctrl` + left-drag slides it; `Ctrl+↑/↓` and `Ctrl+←/→` step and rotate (with `Shift`: finer).
**Point cloud → Keep inside… / Remove inside…** delete with the box.

**Polygon cleaning** (the lasso button, or **Point cloud → Polygon cleaning**): click corners over the 3D view (you can
still turn and zoom); `Enter`, a right click or a double-click closes the polygon, `Backspace` takes the last corner
off, `Esc` cancels. A polygon selects the cloud through its whole depth (never behind the camera): its points turn
red. Turn the view and draw more polygons; they add up. The bar at the top then offers **Delete selected**, **Delete
other** (only the points inside stay, in the scans the polygons reach) and **Clear**.

**Pending deletions.** Deleting (box or polygons) is instant: the points disappear at once for everyone, nothing is
rebuilt yet. A bar at the bottom of the 3D view shows how many wait, with **Undo last** and **Apply cleaning**. Apply
(also **Point cloud → Apply cleaning…**) rebuilds each changed scan once with all its deletions. **Each scan is hidden
while it is rebuilt (a few minutes); the previous version goes to the bin.** Tick **Automatically at** and a time to
apply them every day (server time; if the server was off then, as soon as it runs again). Until applied, point
exports leave the deleted points out too; work areas show the change after Apply. At most 32 deletions can wait per
project.

## Noise cleaning (masters)

On the projects page, right-click a project → **Clean noise…**. It removes stray points with too few neighbours: dust
and insects in the air, people and cars caught for a moment, reflections behind glass. Whole people or cars the
scanner caught with dense points stay; crop those with the box.

- **Run preview** goes through every scan without changing it and tells how many points each strength would remove,
  with a map where those points are red.
- **Strength**: **Mild** (fewer than 6 neighbours within about 60 cm; about 0.01 % of a scan; start with it),
  **Medium** (fewer than 10 within about 45 cm; about 0.1 %) or **Strong** (fewer than 20 within about 30 cm; about
  0.5 %). Sparse real things (wires, thin poles, far ground) can look like noise: check them afterwards.
- **Scans**: only the ones not cleaned since upload (the card and the dialog show how many), all again, or the ones
  you tick. **Clean new uploads automatically** cleans each new scan with the chosen strength after its conversion.
- **Stop** drops the waiting scans (the one being rebuilt finishes). **Undo cleaning** puts the scans back while the
  old version is in the bin.

**The scan is hidden while it is rebuilt; the previous version goes to the bin and can be restored until the bin
empties it.**

## Classification (masters)

On the projects page, right-click a project → **Classify…**. Gives every point a class; the classes use the LAS codes
(2 ground, 6 building, …), so other programs read them too.

- **Ground**: streets, pavements, yards and floors under everything standing on them (walls, cars, trees, people); the
  rest becomes *Unassigned*. Runs on the server on every core (finding the ground in 188 million points took about
  70 s on 14 cores; rebuilding the scan comes on top). Big flat roofs seen from
  above may count as ground.
- **AI (street model)**: buildings, low / medium / high vegetation, poles, cars, fences, road markings, wires,
  bollards, bins and people, by a neural network on a computer with a graphics card (the *classification service*,
  started there by hand). The ground comes from the ground finder; the network keeps road markings on it and names
  what stands above. Offered only while the service runs; the dialog says which graphics card it uses. Check the
  result: the network learnt on other streets.

Choose all scans or the ones you tick. Each scan is rebuilt; the previous version goes to the bin. Classes set
otherwise before (not ground or unassigned) are kept. **After classifying, a noise cleaning of that scan can no
longer be undone.** Point cloud panel → Colour → Classification shows the result.

## Denser display (masters)

On the projects page, right-click a project → **Denser display…** and tick scans. In every viewer's browser, points
are added halfway between neighbouring points of those scans, so close up the cloud looks denser. It is for the eye
only: drawing never snaps to them, they are not exported and nothing is stored. It needs more of the graphics card;
each person can switch it off in Point cloud panel → Quality.

## The bin (masters)

Deleted projects and scans, and the versions a cleaning or classification replaced, go to the **Bin** on the projects
page: **Restore**, **Delete for good**, or **Empty bin**. Things are kept 7 days unless you change **Keep for** there;
then they are deleted for good. Only masters see the bin.

## Settings that follow you

Language, light or dark theme, point display, snaps, the CAD panel, the toolbars and the panel layout are saved with
your account and come along on any computer. A new account starts from the defaults; a change you make is only yours.

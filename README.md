# Unity Code Map

See how the C# of a Unity project fits together. Assemblies open into folders, folders into classes, and the arrows show what uses what.

- Open boxes one level at a time, or search for any class, folder or member.
- Click a class to see its members, what it uses and what uses it.
- Click an arrow to see which classes are behind it.
- Open any file at the right line in VS Code, Cursor or Rider.
- Save the map as a single HTML file that works offline.

There is nothing to add to your Unity project.

## In the browser

Open **[dancraa.github.io/unity-code-map](https://dancraa.github.io/unity-code-map/)** and choose your project folder, or drop it on the page. You can also download this repository and open `index.html` yourself.

**Your code stays on your computer.** The page reads it in your browser, and its security policy blocks requests to any other site. The graph library is included, so nothing is loaded from elsewhere.

Choose the project folder rather than `Assets` if you can: it also covers code stored inside `Packages`, and gives the map its name.

**Settings** has three optional things:

| Setting | What it does |
| --- | --- |
| Third-party folders | Hides bought or downloaded code until you tick *Third-party*. The usual places, such as `Assets/Plugins`, are already listed. |
| Highlight a folder | Outlines everything inside one folder. |
| Open files in | Makes files and members open in your editor. VS Code and Cursor also need the project's path, because browsers don't reveal it. |

*Refresh* reads the same folder again after you change code. It needs a browser that lets a page reopen a folder, such as Chrome or Edge. *Save map* needs the page to come from a web server, so it is hidden when you open `index.html` straight from disk; the command line does the same job.

## From the command line

Needs [Node.js](https://nodejs.org) 18.3 or later. From inside a Unity project:

```
npx github:dancraa/unity-code-map --open
```

This writes `Library/CodeMap.html`, which Unity's usual `.gitignore` already leaves out of your repository. Run it with `--help` for the other options.

## Before you share a map

A saved map contains the names of your files, classes and members, but none of the code inside them. It leaves out your computer's folder path unless you use `--with-path`.

## What to expect

- **Links are a close estimate.** The map reads the text of your scripts instead of compiling them. A variable with the same name as a class can count as a link, and things connected only in the Inspector or by reflection don't appear.
- **Only the first branch of an `#if` is read**, so code inside `#else` is missing.
- **Projects without assembly definitions start as one or two big boxes**, because that is how Unity compiles them. Open a box to see the folders inside.
- **Packages installed from the Package Manager are left out.** Only those stored inside your `Packages` folder are included.

## Development

`src/parser.js` turns C# text into the map's data and is shared by the page and the command line. `src/viewer.js` draws it, and `src/open-project.js` is the start screen. There is no build step. Run the tests with `npm test`.

## Licence

[MIT](LICENSE). The included graph libraries, [Cytoscape.js](https://js.cytoscape.org) and its fCoSE layout, are also MIT: see [vendor/LICENSES.txt](vendor/LICENSES.txt).

# Recipes & toolbars gallery

Every `*.sdtoolbar` file in this folder is published on the website's Gallery page with an
"Install in app" link. To share a toolbar:

1. In Smart Dock, open **Toolbars & tools → Share → Export .sdtoolbar**.
2. Add the file here in a pull request. Give it a clear `name` and `description`.
3. The site build validates it with the same schema the app uses (`packages/recipes`), so a
   malformed pack fails CI rather than reaching users.

Packs with macros or key sequences are labelled on the page, and the app shows their code
before anything is installed.

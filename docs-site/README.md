# KSADB docs site

Public tutorials, wiki, and blog for KSADB, built with MkDocs Material.
It lives apart from the Next.js app so that editing a page here never
rebuilds the main site.

## Build and preview

    pip install mkdocs-material
    mkdocs serve                              # live preview on http://127.0.0.1:8000
    mkdocs build --strict --site-dir site      # static output in site/

## Layout

    mkdocs.yml                     theme, nav, and extensions
    docs/index.md                  home page
    docs/tutorials/                step-by-step guides
    docs/wiki/                      reference pages (from the app wiki)
    docs/blog/                      posts (from the app blog)
    docs/assets/img/                screenshots

## Deploy

The static output in `site/` goes to any static host. To stay independent
of the main app, deploy it as its own Cloudflare Pages project (a docs
subdomain) or an R2 bucket, and rebuild it only when `docs-site/` changes.
Content edits then publish in seconds without touching the Next.js build.
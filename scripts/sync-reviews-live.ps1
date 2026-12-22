# Tord Fit — Sync Snappfood Reviews from local Iran IP straight to live Vercel + Supabase
# Never touches live menu prices, items, categories, or site/location info.
Set-Location (Split-Path -Parent $PSScriptRoot)
python sync_snappfood_reviews.py --push-live

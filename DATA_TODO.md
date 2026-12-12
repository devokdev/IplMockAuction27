# DATA_TODO — TATA IPL 2027 Mini-Auction

The following fields were not present in the official BCCI/IPL 2027 PDFs (`TATA_IPL_2027_-_Retained_Player_List.pdf` and `TATA_IPL_2027_Auction_List_3rd_December.pdf`) and are therefore left `null` (with `"verified": false` where applicable) rather than guessed:

1. **`data/teams.json` (Retained Squads)**:
   - `role`, `batting_style`, and `bowling_style` for the 184 retained/traded players (not included in `TATA_IPL_2027_-_Retained_Player_List.pdf`).
   - All 184 retained players are marked `"verified": false` until their role/style metadata is populated from ESPNcricinfo or official squad pages.

2. **`data/auction_pool.json` (282-Player Shortlist)**:
   - `recent_stats` (recent T20/IPL batting & bowling stats) and `t20_rating` (0–100) are set to `null` as they are not part of `TATA_IPL_2027_Auction_List_3rd_December.pdf`.
   - All official PDF fields (`sr_no`, `name`, `role`, `nationality`, `age`, `batting_style`, `bowling_style`, `base_price_cr`, `set`, `set_no`, `status`, `previous_team`) are verified from the official PDF.

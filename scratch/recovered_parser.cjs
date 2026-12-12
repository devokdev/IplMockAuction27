"const fs = require('fs');\
\
const content = fs.readFileSync('players_list_formatted.txt', 'utf8');\
const lines = content.split('\\
');\
\
const retentionsMap = {\
  'CSK': ['Ruturaj Gaikwad', 'Shivam Dube', 'Khaleel Ahmed', 'MS Dhoni', 'Dewald Brevis'],
<truncated 5732 bytes>
const fs = require('fs');
const path = require('path');

const playersFilePath = path.join(__dirname, '../src/data/players.ts');
const fileContent = fs.readFileSync(playersFilePath, 'utf8');

const match = fileContent.match(/export const playersData: Player\[\] = (\[[\s\S]*?\]);/);
const players = JSON.parse(match[1]);

const leagueData = {
  'Kwena Maphaka': { wickets: 12, econ: 8.4 },
  'Lhuan-dre Pretorius': { runs: 245, sr: 135 },
  'Matthew Breetzke': { runs: 416, sr: 135 },
  'Donovan Ferreira': { runs: 180, sr: 175, wickets: 3 },
  'Matt Henry': { wickets: 15, econ: 7.9 },
  'Kyle Jamieson': { wickets: 8, econ: 8.2 },
  'Finn Allen': { runs: 320, sr: 185 },
  'George Linde': { runs: 150, sr: 140, wickets: 10, econ: 7.5 },
  'Dewald Brevis': { runs: 165, sr: 145 },
  'Noor Ahmad': { wickets: 14, econ: 7.2 },
  'Tabraiz Shamsi': { wickets: 11, econ: 8.1 },
  'Lungi Ngidi': { wickets: 12, econ: 8.8 },
  'Anrich Nortje': { wickets: 15, econ: 9.1 },
  'Gerald Coetzee': { wickets: 13, econ: 9.5 },
  'Marco Jansen': { runs: 120, sr: 150, wickets: 11, econ: 8.4 },
  'Will Jacks': { runs: 230, sr: 175, wickets: 2 },
  'Phil Salt': { runs: 435, sr: 182 },
  'Jos Buttler': { runs: 359, sr: 140 },
  'Rilee Rossouw': { runs: 211, sr: 145 },
  'Faf du Plessis': { runs: 438, sr: 161 },
  'David Miller': { runs: 210, sr: 142 },
  'Quinton de Kock': { runs: 250, sr: 134 },
};

const updatedPlayers = players.map(player => {
  let updated = { ...player };
  
  if (leagueData[player.name]) {
    updated.stats = { ...player.stats, ...leagueData[player.name] };
    
    // Recalculate form
    const { runs, sr, wickets, econ } = updated.stats;
    let form = updated.recentForm;
    
    if (runs && sr) {
      form = Math.max(form, (runs / 450) * 0.4 + (sr / 180) * 0.6);
    }
    if (wickets && econ) {
      form = Math.max(form, (wickets / 18) * 0.5 + (Math.max(0, 12 - econ) / 5) * 0.5);
    }
    
    updated.recentForm = parseFloat(Math.min(0.98, form).toFixed(2));
  }

  return updated;
});

const newFileContent = `import type { Player } from '../types';
export const playersData: Player[] = ${JSON.stringify(updatedPlayers, null, 2)};
`;

fs.writeFileSync(playersFilePath, newFileContent);
console.log(`Enriched player data with T20 League performances.`);

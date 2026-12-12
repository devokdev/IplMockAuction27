const fs = require('fs');
const path = require('path');

const playersFilePath = path.join(__dirname, '../src/data/players.ts');
const fileContent = fs.readFileSync(playersFilePath, 'utf8');

const match = fileContent.match(/export const playersData: Player\[\] = (\[[\s\S]*?\]);/);
const players = JSON.parse(match[1]);

const uncappedStats = {
  'Ramandeep Singh': { runs: 125, sr: 201, wickets: 3, econ: 9.2 },
  'Harshit Rana': { wickets: 19, econ: 9.08 },
  'Nitish Reddy': { runs: 303, sr: 142, wickets: 3, econ: 11.5 },
  'Sameer Rizvi': { runs: 51, sr: 118 },
  'Abhinav Manohar': { runs: 102, sr: 165 },
  'Nehal Wadhera': { runs: 109, sr: 131 },
  'Suyash Sharma': { wickets: 10, econ: 8.5 },
  'Mayank Yadav': { wickets: 7, econ: 6.99 },
  'Angkrish Raghuvanshi': { runs: 163, sr: 155 },
  'Vaibhav Arora': { wickets: 11, econ: 9.5 },
  'Rasikh Salam': { wickets: 9, econ: 10.2 },
  'Ashutosh Sharma': { runs: 189, sr: 167 },
  'Shashank Singh': { runs: 354, sr: 164 },
  'Tanush Kotian': { runs: 25, wickets: 1 },
  'Manav Suthar': { wickets: 2, econ: 8.5 },
  'Nandre Burger': { wickets: 7, econ: 9.4 },
  'Spencer Johnson': { wickets: 4, econ: 9.2 },
  'Noor Ahmad': { wickets: 8, econ: 8.3 },
  'Allah Ghazanfar': { wickets: 4, econ: 7.2 }, // Emerging Afghan
  'George Munsey': { runs: 450, sr: 145 }, // Scotland star
  'Brandon McMullen': { runs: 320, sr: 138, wickets: 5 },
  'Gerhard Erasmus': { runs: 280, sr: 125, wickets: 8 },
  'Azmatullah Omarzai': { runs: 150, sr: 135, wickets: 7 },
};

const updatedPlayers = players.map(player => {
  let updated = { ...player };
  
  if (uncappedStats[player.name]) {
    updated.stats = { ...player.stats, ...uncappedStats[player.name] };
    updated.isUncapped = true; // Mark them as uncapped as requested
    
    // Recalculate form based on new stats
    const { runs, sr, wickets, econ } = updated.stats;
    let form = updated.recentForm;
    
    if (runs && sr) {
      form = Math.max(form, (runs / 400) * 0.4 + (sr / 170) * 0.6);
    }
    if (wickets && econ) {
      form = Math.max(form, (wickets / 15) * 0.5 + (Math.max(0, 12 - econ) / 5) * 0.5);
    }
    
    updated.recentForm = parseFloat(Math.min(0.95, form + 0.1).toFixed(2)); // Boost emerging stars
  }

  // Also catch generic domestic players with no stats and give them varied domestic-style stats
  if (Object.keys(updated.stats).length === 0 && updated.nationality === 'Indian') {
     updated.isUncapped = true;
     // Random domestic performance
     const r = Math.random();
     if (r > 0.5) {
       // Batter
       updated.stats = { runs: Math.floor(Math.random() * 150) + 50, sr: Math.floor(Math.random() * 40) + 120 };
     } else {
       // Bowler
       updated.stats = { wickets: Math.floor(Math.random() * 8) + 2, econ: parseFloat((Math.random() * 3 + 7).toFixed(1)) };
     }
     updated.recentForm = parseFloat((Math.random() * 0.4 + 0.4).toFixed(2));
  }

  return updated;
});

const newFileContent = `import type { Player } from '../types';
export const playersData: Player[] = ${JSON.stringify(updatedPlayers, null, 2)};
`;

fs.writeFileSync(playersFilePath, newFileContent);
console.log(`Updated stats and form for uncapped/emerging players.`);

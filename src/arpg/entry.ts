import { ArpgGame } from './ArpgGame';

const root = document.getElementById('game-root');
if (!root) {
  throw new Error('#game-root not found');
}
new ArpgGame(root);

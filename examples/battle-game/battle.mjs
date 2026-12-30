import assert from 'node:assert/strict'

export function act(hero, enemy, action) {
  const events = []
  if (hero.hp <= 0 || enemy.hp <= 0) return events
  let damage
  if (action === 'attack') {
    damage = Math.max(0, hero.power - enemy.armor)
  } else if (action === 'skill' && hero.mp >= 2) {
    hero.mp -= 2
    damage = Math.max(0, hero.power * 2 - enemy.armor)
  } else {
    return events
  }
  enemy.hp = Math.max(0, enemy.hp - damage)
  events.push({ action, damage, remaining: enemy.hp })
  if (enemy.hp === 0) events.push({ action: 'victory' })
  return events
}

const player = { hp: 24, mp: 4, power: 7 }
const target = { hp: 15, armor: 2 }
assert.deepEqual(act(player, target, 'attack'), [{ action: 'attack', damage: 5, remaining: 10 }])
assert.equal(act(player, target, 'skill').at(-1).action, 'victory')
assert.equal(player.mp, 2)
assert.deepEqual(act(player, target, 'attack'), [])
console.log('Battle checks passed')

import test from 'node:test';import assert from 'node:assert/strict';import {pickRows,topicsOf} from '../site/saved.js';
const rows=[{topic:'Recipes',title:'Soup',by:'ann'},{topic:'Recipes',title:'Bread',by:'bo'},{topic:'To watch',title:'Film',by:'ann'},{topic:'Recipes',title:'Odd clip',by:'ann',skip:1}];
test('topics count only what is worth a look, and skip comes last',()=>assert.deepEqual(topicsOf(rows),[['All',3],['Recipes',2],['To watch',1],['Probably skip',1]]));
test('a topic leaves out skipped posts',()=>assert.equal(pickRows(rows,'Recipes','').length,2));
test('searching under All also finds skipped posts',()=>{assert.equal(pickRows(rows,'All','ANN').length,3);assert.equal(pickRows(rows,'All','').length,3)});
test('skip shows only skipped posts',()=>assert.deepEqual(pickRows(rows,'Probably skip','').map(r=>r.title),['Odd clip']));

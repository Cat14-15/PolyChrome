'use strict';
const fs = require('fs');
const path = require('path');

const designFiles = ['interface.json', 'styles.css', 'voice-theme.css'];
const actions = ['export', 'outline', 'panel', 'search', 'settings', 'space', 'sidebar', 'keys'];
const shortcutIds = ['incognito','search','sidebar','voice','settings','keys','panel','upload'];

function parseOptions(text) {
  const options = JSON.parse(text);
  function checkList(key, allowed, min = allowed.length) {
    const list = options[key];
    if (!Array.isArray(list) || list.length < min || new Set(list).size !== list.length ||
        list.some(value => !allowed.includes(value))) throw Error(key + ' 구성이 올바르지 않아요.');
  }
  checkList('menus', ['파일','편집','보기','도움말']);
  checkList('composer', ['voice-btn','mic','send']);
  checkList('toolbar', actions, 1);
  if (!options.toolbar.includes('panel')) throw Error('작업 패널 버튼은 필요합니다.');
  const keys = options.shortcuts;
  if (!keys || Object.keys(keys).length !== shortcutIds.length ||
      new Set(Object.values(keys)).size !== shortcutIds.length ||
      shortcutIds.some(id => typeof keys[id] !== 'string' || !/^(?:Ctrl\+(?:Alt\+)?|Alt\+)(?:Shift\+)?(?:[A-Z0-9,./]|Space|F[1-9]|F1[0-2])$/.test(keys[id]))) {
    throw Error('단축키 조합 또는 중복을 확인해 주세요.');
  }
  for (const [key, limit] of [['placeholder',100],['responseStyle',600]]) {
    if (typeof options[key] !== 'string' || options[key].length > limit) throw Error(key + ' 문구를 확인해 주세요.');
  }
  if (Object.keys(options).length !== 6) throw Error('지원하지 않는 앱 설정입니다.');
  return options;
}

function loadOptions() {
  try {
    return parseOptions(fs.readFileSync(path.join(__dirname,'renderer','interface.json'), 'utf8'));
  } catch (error) {
    console.warn('Polychrome UI', error.message);
    return null;
  }
}

module.exports = { designFiles, actions, parseOptions, loadOptions };

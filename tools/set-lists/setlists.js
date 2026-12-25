import { reportSaveErrors } from '../../js/core/storage.js';
import { keyName } from '../../js/core/session.js';
import {
  getSetLists,
  getSetList,
  createSetList,
  renameSetList,
  deleteSetList,
  removeTuneFromSetList,
  moveTuneInSetList,
} from '../../js/core/setlists.js';

const listOfListsView = document.getElementById('list-of-lists-view');
const createListForm = document.getElementById('create-list-form');
const newListNameInput = document.getElementById('new-list-name');
const emptyMessage = document.getElementById('empty-message');
const listsGrid = document.getElementById('lists-grid');

const listDetailView = document.getElementById('list-detail-view');
const backToListsBtn = document.getElementById('back-to-lists-btn');
const detailNameInput = document.getElementById('detail-name-input');
const deleteListBtn = document.getElementById('delete-list-btn');
const detailEmptyMessage = document.getElementById('detail-empty-message');
const tuneList = document.getElementById('tune-list');

const edit = reportSaveErrors(document.querySelector('main'));
let currentListId = null;

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderListOfLists() {
  const lists = getSetLists();
  emptyMessage.hidden = lists.length > 0;
  listsGrid.innerHTML = lists
    .map(
      (list) => `
      <li class="list-tile" data-list-id="${escapeHtml(list.id)}">
        <button type="button" class="list-tile-btn" data-action="open">
          <h2>${escapeHtml(list.name)}</h2>
          <p>${list.tunes.length} tune${list.tunes.length === 1 ? '' : 's'}</p>
        </button>
        <button type="button" class="list-tile-delete" data-action="delete" title="Delete list">&times;</button>
      </li>`
    )
    .join('');
}

function showListOfLists() {
  currentListId = null;
  history.replaceState(null, '', location.pathname);
  listDetailView.hidden = true;
  listOfListsView.hidden = false;
  renderListOfLists();
}

function tuneRowHtml(tune, index, total) {
  // listId lets Tune Importer show a "next/previous in this set" navigator
  // instead of just opening a single tune with no session context.
  const importerUrl = '../tune-importer/index.html?' + new URLSearchParams({
    tuneId: tune.tuneId, settingId: tune.settingId, listId: currentListId, entryId: tune.entryId,
  });
  return `
    <li class="tune-row" data-index="${index}">
      <div class="tune-row-info">
        <a href="${importerUrl}">${escapeHtml(tune.tuneName)} (${escapeHtml(tune.tuneType)})</a>
        <span class="tune-row-meta">${escapeHtml(keyName(tune.settingKey))}</span>
      </div>
      <div class="tune-row-actions">
        <button type="button" data-action="up" ${index === 0 ? 'disabled' : ''} title="Move up">&#9650;</button>
        <button type="button" data-action="down" ${index === total - 1 ? 'disabled' : ''} title="Move down">&#9660;</button>
        <button type="button" class="remove-btn" data-action="remove" title="Remove">&times;</button>
      </div>
    </li>`;
}

function renderListDetail() {
  const list = getSetList(currentListId);
  if (!list) {
    showListOfLists();
    return;
  }
  detailNameInput.value = list.name;
  detailEmptyMessage.hidden = list.tunes.length > 0;
  tuneList.innerHTML = list.tunes.map((tune, i) => tuneRowHtml(tune, i, list.tunes.length)).join('');
}

function showListDetail(id) {
  currentListId = id;
  history.replaceState(null, '', '?listId=' + encodeURIComponent(id));
  listOfListsView.hidden = true;
  listDetailView.hidden = false;
  renderListDetail();
}

createListForm.addEventListener('submit', edit((e) => {
  e.preventDefault();
  const name = newListNameInput.value.trim();
  if (!name) return;
  const list = createSetList(name);
  newListNameInput.value = '';
  showListDetail(list.id);
}));

listsGrid.addEventListener('click', edit((e) => {
  const button = e.target.closest('button');
  if (!button) return;
  const li = button.closest('.list-tile');
  const listId = li.dataset.listId;
  if (button.dataset.action === 'open') {
    showListDetail(listId);
  } else if (button.dataset.action === 'delete') {
    const list = getSetList(listId);
    if (confirm(`Delete "${list.name}"? This can't be undone.`)) {
      deleteSetList(listId);
      renderListOfLists();
    }
  }
}));

backToListsBtn.addEventListener('click', showListOfLists);

detailNameInput.addEventListener('change', edit(() => {
  const name = detailNameInput.value.trim();
  if (name) renameSetList(currentListId, name);
  else detailNameInput.value = getSetList(currentListId)?.name || '';
}));

deleteListBtn.addEventListener('click', edit(() => {
  const list = getSetList(currentListId);
  if (!list) return;
  if (confirm(`Delete "${list.name}"? This can't be undone.`)) {
    deleteSetList(currentListId);
    showListOfLists();
  }
}));

tuneList.addEventListener('click', edit((e) => {
  const button = e.target.closest('button');
  if (!button) return;
  const index = Number(button.closest('.tune-row').dataset.index);
  const action = button.dataset.action;
  if (action === 'up') moveTuneInSetList(currentListId, index, -1);
  else if (action === 'down') moveTuneInSetList(currentListId, index, 1);
  else if (action === 'remove' && confirm('Remove this tune from the set list?')) {
    removeTuneFromSetList(currentListId, index);
  }
  renderListDetail();
}));

// Deep link from Tune Importer's "Add to Set List" - jump straight into a
// list's detail view instead of the list-of-lists view, e.g.
// index.html?listId=abc123.
const deepLinkListId = new URLSearchParams(window.location.search).get('listId');
if (deepLinkListId && getSetList(deepLinkListId)) {
  showListDetail(deepLinkListId);
} else {
  showListOfLists();
}

<script setup>
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
} from 'vue';
import { utcTime } from './model.js';
import { workflowRequest } from './workflowApi.js';

const props = defineProps({
  eventKey: { type: String, required: true },
  session: { type: Object, required: true },
});
const emit = defineEmits(['decision-updated']);

const decisions = ['Pending review', 'Monitor', 'Escalate', 'Dismiss'];
const analyst = computed(() => props.session.account.role === 'analyst');
const event = shallowRef(null);
const editor = ref(null);
const decisionInput = ref(null);
const noteInput = ref(null);
const reloadButton = ref(null);
const workflowNotice = ref(null);
const changeButton = ref(null);
const addButton = ref(null);
const editButtons = new Map();
const busy = ref(false);
const conflict = ref(false);
const error = ref('');
const notice = ref('');
const abort = new AbortController();
const eventPath = `/events/${encodeURIComponent(props.eventKey)}`;

function request(path, options = {}) {
  return workflowRequest(path, {
    ...options,
    csrfToken: props.session.csrfToken,
    signal: abort.signal,
  });
}

function timestamp(value) {
  return utcTime(value, { withSeconds: true });
}

function showError(failure) {
  if (abort.signal.aborted) return;
  error.value =
    failure.status === 401 || failure.status === 403
      ? 'This test session could not access the workflow. Sign out or refresh the page to restore your session.'
      : failure.message;
}

async function loadWorkflow() {
  busy.value = true;
  error.value = '';
  try {
    const saved = await request(eventPath);
    if (abort.signal.aborted) return;
    event.value = saved;
    if (conflict.value && editor.value) {
      const latest =
        editor.value.kind === 'decision'
          ? event.value.decision
          : event.value.notes.find(({ id }) => id === editor.value.id);
      editor.value.revision = latest?.revision ?? 0;
      conflict.value = false;
      notice.value =
        'Latest saved version shown. Review it before saving your draft.';
    }
  } catch (failure) {
    showError(failure);
  } finally {
    busy.value = false;
  }
  if (notice.value) {
    await nextTick();
    workflowNotice.value?.focus();
  }
}

async function startEdit(kind, saved) {
  error.value = '';
  notice.value = '';
  editor.value =
    kind === 'decision'
      ? {
          kind,
          status: saved?.status ?? '',
          text: saved?.rationale ?? '',
          revision: saved?.revision ?? 0,
        }
      : {
          kind,
          id: saved?.id,
          text: saved?.text ?? '',
          revision: saved?.revision,
        };
  await nextTick();
  (kind === 'decision' ? decisionInput.value : noteInput.value)?.focus();
}

async function closeEditor() {
  const { kind, id } = editor.value;
  editor.value = null;
  conflict.value = false;
  error.value = '';
  await nextTick();
  const button =
    kind === 'decision'
      ? changeButton.value
      : id
        ? editButtons.get(id)
        : addButton.value;
  button?.focus({ preventScroll: true });
}

async function save() {
  if (busy.value || conflict.value || !editor.value?.text.trim()) return;
  const { kind, status, text, id, revision } = editor.value;
  if (kind === 'decision' && !decisions.includes(status)) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const decision = kind === 'decision';
    const resource = decision
      ? 'decision'
      : id
        ? `notes/${encodeURIComponent(id)}`
        : 'notes';
    const result = await request(`${eventPath}/${resource}`, {
      method: decision || id ? 'PUT' : 'POST',
      body: decision
        ? { status, rationale: text.trim(), revision }
        : { text: text.trim(), ...(id ? { revision } : {}) },
    });
    if (abort.signal.aborted) return;
    event.value = result;
    notice.value = decision ? 'Decision saved.' : 'Note saved.';
    await closeEditor();
    if (decision && !abort.signal.aborted)
      emit('decision-updated', {
        key: props.eventKey,
        decision: result.decision,
      });
  } catch (failure) {
    if (failure.status === 409) {
      conflict.value = true;
      error.value =
        'The saved version changed while you were editing. Reload it to compare with your draft.';
    } else showError(failure);
  } finally {
    busy.value = false;
  }
  if (conflict.value) {
    await nextTick();
    reloadButton.value?.focus();
  }
}

function setEditButton(id, button) {
  if (button) editButtons.set(id, button);
  else editButtons.delete(id);
}

onMounted(loadWorkflow);
onUnmounted(() => abort.abort());
</script>

<template>
  <section class="hs-workflow" aria-labelledby="hs-workflow-title">
    <h3 id="hs-workflow-title">Test notes and screening</h3>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="notice" ref="workflowNotice" role="status" tabindex="-1">{{
      notice
    }}</p>
    <button
      v-if="conflict"
      ref="reloadButton"
      type="button"
      class="hs-action"
      :disabled="busy"
      @click="loadWorkflow"
      >Reload saved version</button
    >
    <p v-if="busy && !event" class="hs-muted" role="status"
      >Loading notes and screening…</p
    >
    <button
      v-else-if="!event"
      type="button"
      class="hs-action"
      @click="loadWorkflow"
      >Retry notes and screening</button
    >

    <template v-if="event">
      <h4>Screening decision</h4>
      <template v-if="event.decision">
        <p
          ><strong>{{ event.decision.status }}</strong></p
        >
        <p class="hs-workflow-text">{{ event.decision.rationale }}</p>
        <p class="hs-muted">
          {{ event.decision.author.label }} ·
          <time :datetime="event.decision.recordedAt">{{
            timestamp(event.decision.recordedAt)
          }}</time>
          · Version {{ event.decision.revision }}
        </p>
      </template>
      <p v-else>Not reviewed</p>
      <button
        v-if="analyst && !editor"
        ref="changeButton"
        type="button"
        class="hs-action"
        @click="startEdit('decision', event.decision)"
      >
        {{ event.decision ? 'Change decision' : 'Set decision' }}
      </button>

      <form
        v-if="editor?.kind === 'decision'"
        class="hs-workflow-form"
        @submit.prevent="save"
      >
        <label>
          Decision
          <select
            ref="decisionInput"
            v-model="editor.status"
            required
            :disabled="busy"
          >
            <option value="" disabled>Select a decision</option>
            <option v-for="status in decisions" :key="status" :value="status">{{
              status
            }}</option>
          </select>
        </label>
        <label>
          Rationale (required)
          <textarea
            v-model="editor.text"
            required
            :disabled="busy"
            maxlength="1000"
            rows="3"
            aria-describedby="hs-test-text"
          />
        </label>
        <p id="hs-test-text" class="hs-muted"
          >Use fabricated test text only. Leave out personal identifiers.</p
        >
        <div class="hs-workflow-actions">
          <button
            type="submit"
            class="hs-action"
            :disabled="
              busy || conflict || !editor.status || !editor.text.trim()
            "
            >Save decision</button
          >
          <button
            type="button"
            class="hs-action"
            :disabled="busy"
            @click="closeEditor"
            >Cancel</button
          >
        </div>
      </form>

      <h4>Analyst notes</h4>
      <p v-if="!event.notes.length" class="hs-muted">No test notes yet.</p>
      <ul v-else class="hs-workflow-entries">
        <li v-for="note in event.notes" :key="note.id">
          <p class="hs-workflow-text">{{ note.text }}</p>
          <p class="hs-muted">
            {{ note.author.label }} ·
            <time :datetime="note.recordedAt">{{
              timestamp(note.recordedAt)
            }}</time>
            · Version {{ note.revision }}
          </p>
          <button
            v-if="analyst && note.author.id === session.account.id && !editor"
            :ref="(button) => setEditButton(note.id, button)"
            type="button"
            class="hs-action"
            @click="startEdit('note', note)"
            >Edit note</button
          >
        </li>
      </ul>
      <button
        v-if="analyst && !editor"
        ref="addButton"
        type="button"
        class="hs-action"
        @click="startEdit('note')"
        >Add note</button
      >
      <form
        v-if="editor?.kind === 'note'"
        class="hs-workflow-form"
        @submit.prevent="save"
      >
        <label>
          {{ editor.id ? 'Edit your note' : 'New note' }}
          <textarea
            ref="noteInput"
            v-model="editor.text"
            required
            :disabled="busy"
            maxlength="2000"
            rows="3"
            aria-describedby="hs-test-text"
          />
        </label>
        <p id="hs-test-text" class="hs-muted"
          >Use fabricated test text only. Leave out personal identifiers.</p
        >
        <div class="hs-workflow-actions">
          <button
            type="submit"
            class="hs-action"
            :disabled="busy || conflict || !editor.text.trim()"
            >Save note</button
          >
          <button
            type="button"
            class="hs-action"
            :disabled="busy"
            @click="closeEditor"
            >Cancel</button
          >
        </div>
      </form>

      <details v-if="event.history.length">
        <summary>Edit history</summary>
        <ol class="hs-workflow-entries">
          <li v-for="(entry, index) in event.history" :key="index">
            <p
              ><strong>{{
                entry.kind === 'decision' ? entry.status : 'Note'
              }}</strong>
              · Version {{ entry.revision }}</p
            >
            <p class="hs-muted">
              {{ entry.author.label }} ·
              <time :datetime="entry.recordedAt">{{
                timestamp(entry.recordedAt)
              }}</time>
            </p>
            <p class="hs-workflow-text">{{
              entry.kind === 'decision' ? entry.rationale : entry.text
            }}</p>
          </li>
        </ol>
      </details>
    </template>
  </section>
</template>

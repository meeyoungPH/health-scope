import { shallowReactive } from 'vue';
export const travelNoticesState = shallowReactive({
  enabled: false,
  loading: false,
  status: 'Off',
  snapshot: null,
  records: [],
  level: '',
  type: '',
  destination: '',
  includeUnlisted: false,
  eventView: null,
  selection: null,
});

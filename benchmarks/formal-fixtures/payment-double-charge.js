function transition(event) {
  switch (state) {
    case 'idle':
      state = 'paying';
      break;
    case 'paying':
      state = 'done';
      break;
    case 'done':
      state = 'paying';
      break;
  }
}

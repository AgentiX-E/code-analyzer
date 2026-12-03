enum S { IDLE, PAYING, DONE }

class Flow {
  S state = S.IDLE;

  void step(String e) {
    switch (state) {
      case IDLE: state = S.PAYING; break;
      case PAYING: state = S.DONE; break;
      case DONE: state = S.DONE; break;
    }
  }
}

public enum PayState { IDLE, PAYING, DONE }

public class Payment {
  private PayState state = PayState.IDLE;

  public void transition(String event) {
    switch (state) {
      case IDLE: state = PayState.PAYING; break;
      case PAYING: state = PayState.DONE; break;
      case DONE: state = PayState.PAYING; break;
    }
  }
}

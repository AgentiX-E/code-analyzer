from enum import Enum


class PayState(Enum):
    IDLE = 0
    PAYING = 1
    DONE = 2


class Payment:
    def __init__(self):
        self.state = PayState.IDLE

    def transition(self, event):
        match self.state:
            case PayState.IDLE:
                self.state = PayState.PAYING
            case PayState.PAYING:
                self.state = PayState.DONE
            case PayState.DONE:
                self.state = PayState.PAYING

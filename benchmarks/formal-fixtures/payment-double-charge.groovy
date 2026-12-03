class Payment {
    String state = "IDLE"

    void transition(String event) {
        switch (state) {
            case "IDLE":
                state = "PAYING"
                break
            case "PAYING":
                state = "DONE"
                break
            case "DONE":
                state = "PAYING"
                break
        }
    }
}

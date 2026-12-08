| arm | precision | recall | F1 | findings |
| --- | ---: | ---: | ---: | ---: |
| with agent + codeContext | 33.07 % | 22.35 % | 26.67 % | 251 |
| without it | 37.78 % | 30.31 % | 33.63 % | 270 |
| **difference** | −4.71 | −7.96 | −6.97 | -19 |

Paired over 452 goldens: 52 both, 50 with-only, 69 without-only, exact p = 0.0985. The smallest difference this test resolves at 119 discordant pairs is 5.09 points; the observed coverage difference is −4.20 points. **Verdict: refused-under-resolution.**
